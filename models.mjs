import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export const presets = {
  claude: { label: 'Claude Code', model: 'opus', models: ['opus','sonnet','haiku'], effort: 'high' },
  openai: { label: 'OpenAI', url: 'https://api.openai.com/v1', model: 'gpt-4.1' },
  deepseek: { label: 'DeepSeek', url: 'https://api.deepseek.com/v1', model: '' },
  custom: { label: '自定义接口', url: '', model: '' }
};

export function modelStore(root) {
  const file = path.join(root, '_model-config.json');
  function read() {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (err) { if (err.code !== 'ENOENT') throw err; return { active: 'claude', profiles: {} }; }
  }
  function profile(id, state) {
    if (!Object.hasOwn(presets, id)) throw Error('请选择服务商');
    return { ...presets[id], ...state.profiles[id] };
  }
  function draft(input, state) {
    const old = profile(input.provider, state);
    const model = String(input.model || '').trim();
    if (!model || model.length > 256) throw Error('请填写有效模型 ID');
    if (input.provider === 'claude') {
      if (!['low','medium','high'].includes(input.effort)) throw Error('请选择思考强度');
      return { model, effort: input.effort };
    }
    let u;
    try { u = new URL(input.url); } catch { throw Error('请输入完整的接口地址，例如 https://example.com/v1'); }
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(u.hostname))) throw Error('远程接口需要 HTTPS');
    if (u.username || u.password || u.search || u.hash) throw Error('接口地址不能包含认证信息或查询参数');
    const url = u.href.replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
    const apiKey = input.clearKey ? '' : String(input.apiKey || (url === old.url ? old.apiKey || '' : '')).trim();
    if (old.apiKey && url !== old.url && !input.apiKey && !input.clearKey) throw Error('接口地址已变更，请重新输入密钥或选择无密钥');
    return { model, url, apiKey, noAuth: Boolean(input.clearKey) };
  }
  return {
    active() { const s = read(); return { provider: s.active, ...profile(s.active,s) }; },
    public() {
      const s = read();
      return { active: s.active, profiles: Object.fromEntries(Object.keys(presets).map(id => {
        const { apiKey, ...rest } = profile(id,s);
        return [id, { ...rest, hasKey: Boolean(apiKey) }];
      })) };
    },
    draft(input) { return draft(input,read()); },
    save(input) {
      const s = read();
      s.profiles[input.provider] = draft(input,s);
      s.active = input.provider;
      fs.mkdirSync(root,{ recursive: true });
      const tmp = file + '.' + randomUUID();
      fs.writeFileSync(tmp,JSON.stringify(s),{ mode: 0o600 });
      fs.renameSync(tmp,file);
    }
  };
}

const HTTP_PROBLEMS = {
  400: ['api_request', '服务商拒绝请求。请核对模型 ID 及接口协议。'],
  401: ['api_auth', '密钥未通过认证。请重新填写该服务商的 API Key。'],
  402: ['api_balance', '账户余额或套餐额度不足，请检查服务商账户。'],
  403: ['api_permission', '账户没有访问权限。请确认密钥可使用该模型。'],
  404: ['api_not_found', '找不到接口或模型。请核对 Base URL 和模型 ID。'],
  422: ['api_request', '服务商拒绝这些参数。请确认模型支持 Chat Completions 流式输出。'],
  429: ['api_rate_limit', '请求受限。请稍后重试，并检查服务商的请求频率和额度。']
};
function problem(code, message) {
  return Object.assign(new Error(message), { code });
}

export async function apiRequest(p, route, payload, signal) {
  let res;
  try { res = await fetch(p.url + '/' + route, {
    method: payload ? 'POST' : 'GET', redirect: 'error', signal,
    headers: { ...(p.apiKey ? { Authorization: 'Bearer ' + p.apiKey } : {}), 'Content-Type': 'application/json' },
    body: payload ? JSON.stringify(payload) : undefined
  }); } catch (e) {
    if (signal?.aborted) throw e;
    throw problem('api_network', '未能连接到接口。请检查服务是否启动、地址和网络代理。');
  }
  if (!res.ok) {
    await res.body?.cancel();
    const [code, message] = HTTP_PROBLEMS[res.status] ||
      (res.status >= 500 ? ['api_unavailable','服务商暂时不可用，请稍后重试。'] : ['api_request','请核对接口地址与模型设置。']);
    throw problem(code, 'HTTP ' + res.status + ' · ' + message);
  }
  return res;
}

async function* responseLines(body) {
  const decoder = new TextDecoder();
  let rest = '';
  for await (const chunk of body) {
    rest += decoder.decode(chunk, { stream: true });
    const lines = rest.split('\n');
    rest = lines.pop();
    yield* lines;
  }
  rest += decoder.decode();
  if (rest) yield rest;
}

export function apiAgent(p, system, prompt, onDelta) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(new DOMException('模型响应超时', 'TimeoutError')), 300000);
  let text = '';
  const done = (async () => {
    try {
      const res = await apiRequest(p,'chat/completions',{ model: p.model, stream: true, messages: [
        { role: 'system', content: system }, { role: 'user', content: prompt }
      ] },ctl.signal);
      let finished = false;
      let reportedModel;
      for await (const line of responseLines(res.body)) {
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') { finished = true; break; }
        if (!data) continue;
        let event;
        try { event = JSON.parse(data); } catch { throw problem('api_stream', '服务商返回的流数据格式异常，请检查兼容接口。'); }
        if (event.error) throw problem('api_stream', '服务商在生成途中返回错误，可重试本次问题。');
        if (typeof event.model === 'string') reportedModel = event.model;
        const choice = event.choices?.[0];
        const delta = choice?.delta?.content;
        if (typeof delta === 'string') { text += delta; onDelta(delta); }
        if (choice?.finish_reason === 'stop') finished = true;
        else if (choice?.finish_reason === 'length') throw problem('api_length', '回答已达到输出长度上限。请缩小问题范围，或换用支持更长输出的模型。');
        else if (choice?.finish_reason === 'content_filter') throw problem('api_filter', '服务商的内容过滤结束了本次生成，可调整问题后重新提问。');
        else if (choice?.finish_reason) throw problem('api_output', '模型结束时要求执行额外操作，请选择能直接返回文本的聊天模型。');
      }
      if (!text.trim()) throw problem('api_empty', '没有收到回答文字。请确认模型支持 Chat Completions 流式输出。');
      if (!finished) throw problem('api_incomplete', '回答流提前结束。已收到的内容可能不完整，请重新提问。');
      return { text, model: reportedModel || p.model };
    } catch (e) {
      if (ctl.signal.aborted) return { error: ctl.signal.reason?.name === 'TimeoutError' ? 'api_timeout' : 'cancelled', message: '模型请求已停止。', text };
      return { error: e.code?.startsWith('api_') ? e.code : 'api_incomplete',
        message: e.code?.startsWith('api_') ? e.message : '连接在生成途中中断，请重试。', text };
    }
    finally { clearTimeout(timer); ctl.abort(); }
  })();
  return { done, kill: () => ctl.abort() };
}
