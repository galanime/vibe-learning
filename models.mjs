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
    const u = new URL(input.url);
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(u.hostname))) throw Error('远程接口需要 HTTPS');
    if (u.username || u.password || u.search || u.hash) throw Error('接口地址不能包含认证信息或查询参数');
    const url = u.href.replace(/\/+$/, '');
    const apiKey = input.clearKey ? '' : String(input.apiKey || (url === old.url ? old.apiKey || '' : '')).trim();
    if (old.apiKey && url !== old.url && !input.apiKey && !input.clearKey) throw Error('接口地址已变更，请重新输入密钥或选择无密钥');
    return { model, url, apiKey };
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

export async function apiRequest(p, route, payload, signal) {
  const res = await fetch(p.url + '/' + route, {
    method: payload ? 'POST' : 'GET', redirect: 'error', signal,
    headers: { ...(p.apiKey ? { Authorization: 'Bearer ' + p.apiKey } : {}), 'Content-Type': 'application/json' },
    body: payload ? JSON.stringify(payload) : undefined
  });
  if (!res.ok) throw Error('服务商返回 HTTP ' + res.status);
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
  const timer = setTimeout(() => ctl.abort(), 300000);
  let text = '';
  const done = (async () => {
    try {
      const res = await apiRequest(p,'chat/completions',{ model: p.model, stream: true, messages: [
        { role: 'system', content: system }, { role: 'user', content: prompt }
      ] },ctl.signal);
      for await (const line of responseLines(res.body)) {
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') break;
        if (!data) continue;
        const event = JSON.parse(data);
        if (event.error) throw Error('服务商中断了回答');
        const delta = event.choices?.[0]?.delta?.content;
        if (typeof delta === 'string') { text += delta; onDelta(delta); }
      }
      if (!text) throw Error('未收到文本，请确认接口支持 Chat Completions 流式输出');
      return { text, model: p.model };
    } catch (e) { return { error: 'upstream_error', message: e.message, text }; }
    finally { clearTimeout(timer); ctl.abort(); }
  })();
  return { done, kill: () => ctl.abort() };
}
