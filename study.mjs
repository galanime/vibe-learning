import fs from 'node:fs';
import path from 'node:path';
import { escapeHtml } from './render.mjs';

const list = value => Array.isArray(value) ? value : [];
const text = value => typeof value === 'string' ? value.trim() : '';
const line = value => text(value).replace(/\s+/g, ' ');
const blocksOf = qa => list(qa.blocks).concat(...list(qa.extra).map(group => list(group?.blocks)));

export function calendarDay(date, days = 0) {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
}

function readableBlock(block) {
  if (!block || typeof block !== 'object') return '';
  if (block.t === 'text') return text(block.md);
  if (block.t === 'fold') return [text(block.title), text(block.md)].filter(Boolean).join('\n\n');
  if (block.t === 'saved') return [text(block.note), text(block.path)].filter(Boolean).join(' · ');
  if (block.t === 'img') return list(block.items).map(it => text(it?.caption)).filter(Boolean).join('\n');
  if (block.t !== 'view') return '';
  const lines = [line(block.title), text(block.alt)].filter(Boolean);
  if (block.kind === 'steps' || block.kind === 'flow') {
    const actors = new Map(list(block.actors).map(a => [a?.id, line(a?.name) || line(a?.id)]));
    list(block.steps).forEach((s, i) => {
      const route = s?.from && s?.to ? [actors.get(s.from) || s.from, actors.get(s.to) || s.to].join(' → ') : actors.get(s?.at);
      const desc = [route, text(s?.title), text(s?.md) || text(s?.say) || text(s?.body)].filter(Boolean).join(' · ');
      if (desc) lines.push((i + 1) + '. ' + desc);
    });
  }
  if (block.kind === 'web') {
    const rel = {contains:'包含',partOf:'属于',isa:'是一种',kind:'它的一种',needs:'依赖',usedBy:'被依赖',causes:'导致',because:'起因',contrast:'对比',extends:'延伸',example:'例子'};
    lines.push([text(block.center?.name), text(block.center?.note)].filter(Boolean).join(' · '));
    for (const link of list(block.links)) lines.push([rel[link?.rel] || text(link?.rel),text(link?.name),text(link?.note)].filter(Boolean).join(' · '));
  }
  if (block.kind === 'analogy') {
    lines.push(text(block.source));
    for (const pair of list(block.pairs)) lines.push([text(pair?.real),text(pair?.like)].filter(Boolean).join(' ↔ '));
    if (text(block.breaks)) lines.push('类比的边界 · ' + text(block.breaks));
  }
  if (block.kind === 'layers') {
    lines.push(text(block.label));
    list(block.layers).forEach((layer,i) => lines.push((i+1) + '. ' + [text(layer?.name),text(layer?.note)].filter(Boolean).join(' · ')));
  }
  if (block.kind === 'instance') {
    if (text(block.code)) {
      lines.push(block.code);
      for (const mark of list(block.marks)) lines.push('第 ' + mark?.line + ' 行 · ' + text(mark?.note));
    } else {
      for (const row of list(block.rows)) lines.push([text(row?.label),String(row?.value ?? '')].filter(Boolean).join(' · '));
    }
  }
  if (block.kind === 'timeline') {
    for (const event of list(block.events)) lines.push([text(event?.when),text(event?.what),text(event?.note)].filter(Boolean).join(' · '));
  }
  if (block.kind === 'scale') {
    for (const item of list(block.items)) {
      const amount = [String(item?.value ?? ''),text(block.unit)].filter(Boolean).join(' ');
      lines.push([text(item?.name),amount,text(item?.label)].filter(Boolean).join(' · '));
    }
    if (block.log) lines.push('对数刻度');
  }
  if (block.kind === 'tree') {
    const visit = (node, depth) => {
      if (!node || depth > 8) return;
      lines.push('  '.repeat(depth) + '- ' + [text(node.name), text(node.note)].filter(Boolean).join(' · '));
      list(node.children).forEach(child => visit(child,depth+1));
    };
    visit(block.root,0);
  }
  if (block.kind === 'compare') list(block.rows).forEach(row => {
    lines.push([text(row?.aspect), ...list(row?.values).map((value,i) => [line(block.items?.[i]?.name),String(value)].filter(Boolean).join('：'))].filter(Boolean).join(' · '));
  });
  if (block.kind === 'formula') {
    lines.push(text(block.tex),text(block.read));
    for (const part of list(block.parts)) lines.push([text(part?.sym),text(part?.means)].filter(Boolean).join(' · '));
  }
  if (block.kind === 'cause') lines.push(list(block.chain).map(n=>text(n?.text)).join(' → '),text(block.flip));
  if (text(block.bottom)) lines.push(text(block.bottom));
  if (!lines.length) lines.push('图解（' + (line(block.kind) || '图') + '）');
  return lines.filter(Boolean).join('\n');
}

export function readReview(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir,'data','review.json'), 'utf8')); }
  catch (err) { if (err.code === 'ENOENT') return {}; throw err; }
}

export function studyDeck(topic, docs, records, date = new Date()) {
  const today = calendarDay(date);
  const retellThreads = new Set(docs.filter(q => q.retell && q.thread).map(q => q.thread));
  const eligible = docs.filter(q => q.id && text(q.q) && blocksOf(q).length && !q.interrupted && !q.lesson && !retellThreads.has(q.thread));
  const due = eligible.filter(q => records[q.id]?.due <= today).sort((a,b) => records[a.id].due.localeCompare(records[b.id].due));
  const fresh = eligible.filter(q => !Object.hasOwn(records,q.id));
  const next = due[0] || fresh[0];
  const scheduled = eligible.map(q => records[q.id]?.due).filter(d => d > today).sort();
  return {
    sources: studySources(topic.sources),
    title: text(topic.title), total: eligible.length, due: due.length, fresh: fresh.length, nextDay: scheduled[0] || null,
    card: next ? { id: next.id, question: next.q, answer: blocksOf(next).map(readableBlock).filter(Boolean).join('\n\n'),
      anchor: text(next.anchor?.text), thread: text(next.thread), stamp: records[next.id]?.at || '', lastNote: records[next.id]?.note || '' } : null
  };
}

export function updateReview(records, card, input, date = new Date()) {
  if (!card || input?.id !== card.id || input.stamp !== card.stamp) return { status: 409, error: '练习进度已更新，请重新载入当前题。' };
  if (![1,3,7].includes(input.days) || typeof input.note !== 'string' || input.note.length > 3000)
    return { status: 400, error: '请选择复习间隔，复述限 3000 字。' };
  return { records: { ...records, [card.id]: { due: calendarDay(date,input.days), at: date.toISOString(), note: input.note.trim() || text(records[card.id]?.note) } } };
}

function webAddress(value) {
  try { const u = new URL(value); return ['http:', 'https:'].includes(u.protocol) && !u.username && !u.password ? u.href : ''; }
  catch { return ''; }
}

function studySources(sources) {
  const result = [];
  for (const item of list(sources)) {
    const href = webAddress(item?.url);
    if (href) {
      result.push({ kind: 'web', domain: new URL(href).hostname, href, note: line(item.note) });
      continue;
    }
    const file = text(item?.path);
    const name = path.win32.basename(file);
    if (name && name !== '.' && name !== '..') result.push({ kind: 'file', name });
  }
  return result;
}

export function projectExport(format, topic, docs, records) {
  if (format === 'json') return JSON.stringify({ format: 'vibe-learning.project', version: 1, topic, questions: docs, review: records }, null, 2) + '\n';
  if (format === 'html') return handout(topic, docs, records);
  const out = ['# ' + (line(topic.title) || '学习笔记'), text(topic.scope)];
  const numbers = new Map(docs.map((q,i) => [q.id,i + 1]));
  const heads = new Map(docs.filter(q => q.thread && (q.anchor || q.retell)).map(q => [q.thread,q]));
  for (const [i,q] of docs.entries()) {
    out.push('## ' + (i + 1) + '. ' + line(q.q));
    const head = heads.get(q.thread);
    const source = head?.anchor || head?.retell;
    if (source) {
      const n = numbers.get(source.qa);
      out.push([head.retell ? '复述' : '分支追问', n ? '源自第 ' + n + ' 问' : '', line(source.text)].filter(Boolean).join(' · '));
    }
    for (const b of blocksOf(q)) out.push(readableBlock(b));
    if (q.interrupted) out.push('（此回答曾中断）');
    if (records[q.id]?.note) out.push('**我的复述**\n\n' + records[q.id].note);
  }
  const urls = list(topic.sources).map(s=>webAddress(s?.url)).filter(Boolean);
  if (urls.length) out.push('## 项目参考资料', [...new Set(urls)].map(u => '- <' + u + '>').join('\n'));
  return out.filter(Boolean).join('\n\n') + '\n';
}

// SVG 作为图像载入，导出页不执行图中代码。为旧图补上独立显示所需的命名空间和主题色。
function stepStyle(svg, step) {
  const hidden = new Set();
  const past = new Set();
  for (const m of svg.matchAll(/\s(data-step|data-say)\s*=\s*(["'])([\d\s-]+)\2/g)) {
    const range = /^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/.exec(m[3]);
    if (!range) continue;
    const start = Number(range[1]);
    const end = range[2] ? Number(range[2]) : Infinity;
    // 属性值只含数字、空白和横杠。CSS 字符串中的换行需要转义。
    const value = m[3].replace(/[\n\r\f]/g, ch => '\\' + ch.charCodeAt(0).toString(16) + ' ');
    const selector = '[' + m[1] + '="' + value + '"]';
    if (step < start || step > end) hidden.add(selector);
    else if (m[1] === 'data-say' && step > start) past.add(selector);
  }
  return (hidden.size ? [...hidden].join(',') + '{display:none!important}' : '') +
    (past.size ? [...past].join(',') + '{opacity:.5}' : '');
}

function embeddedDiagram(svg, label, step = 0) {
  const clean = text(svg);
  if (!/^<svg[\s>]/i.test(clean)) return '';
  const styled = clean.replace(/^<svg\b([^>]*)>/i, (_,attrs) =>
    '<svg' + (/\sxmlns\s*=/.test(attrs) ? '' : ' xmlns="http://www.w3.org/2000/svg"') + attrs +
    '><style>:root{--ink:#203b33;--ink-2:#40574a;--ink-3:#5d736b;--rule:#cbd7cd;--paper:#f6f5ef;--sheet:#fffefa;--accent:#276657;--accent-ink:#fff;--accent-soft:#e0eee4;--code-bg:#eff3ee;--marker:#ffe07a;--ok:#187752}text{font-family:sans-serif;fill:var(--ink)}' + (step ? stepStyle(clean, step) : '') + '</style>');
  return '<img alt="' + escapeHtml(label || '图解') + '" src="data:image/svg+xml;base64,' + Buffer.from(styled).toString('base64') + '">';
}

function handout(topic, docs, records) {
  const esc = escapeHtml;
  const headers = new Map(docs.filter(q => q.thread && (q.anchor || q.retell)).map(q=>[q.thread,q]));
  const index = new Map(docs.map((q,i)=>[q.id,i+1]));
  const content = docs.map((q,i) => {
    const head = headers.get(q.thread);
    const parent = index.get(head?.anchor?.qa || head?.retell?.qa);
    const from = parent ? '<a href="#q-'+parent+'">源自第 '+parent+' 问</a>' : '';
    const blocks = blocksOf(q).map(b => {
      if (b?.t === 'view' && b.kind === 'steps' && list(b.steps).length) {
        const shared = text(b.svg);
        const frames = list(b.steps).filter(s => s && (shared ? text(s.md) || text(s.say) : text(s.svg))).slice(0,16);
        if (frames.length) {
          const pages = frames.map((s,i) => {
            const caption = '第 ' + (i+1) + ' 步' + (s.md || s.say ? ' · ' + (s.md || s.say) : '');
            return '<figure>' + embeddedDiagram(shared || s.svg, caption, shared ? i+1 : 0) +
              '<figcaption>' + esc(caption) + '</figcaption></figure>';
          });
          return '<div class="block"><h3>' + esc(line(b.title) || '分步图解') + '</h3>' + pages.join('') + '</div>';
        }
      }
      const summary = readableBlock(b);
      const art = b?.t === 'view' ? embeddedDiagram(b.svg,b.alt || b.title) : '';
      return '<div class="block">'+art+'<div class="copy">'+esc(summary)+'</div></div>';
    }).join('');
    const note = records[q.id]?.note;
    return '<section id="q-'+(i+1)+'">'+from+'<h2>'+esc(q.q)+'</h2>'+blocks+
      (q.interrupted ? '<p>此回答曾中断。</p>' : '')+(note ? '<aside><b>我的复述</b><p class="copy">'+esc(note)+'</p></aside>' : '')+'</section>';
  }).join('');
  const title = esc(text(topic.title) || '学习笔记');
  const toc = docs.map((q,i)=>'<li><a href="#q-'+(i+1)+'">'+esc(q.q)+'</a></li>').join('');
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src &apos;none&apos;; img-src data:; style-src &apos;unsafe-inline&apos;; base-uri &apos;none&apos;"><title>'+title+'</title><style>'
    +'body{max-width:800px;margin:auto;padding:28px 20px;color:#203b33;background:#faf9f3;font:16px/1.7 system-ui,sans-serif;overflow-wrap:anywhere}h1{font-family:serif;font-size:2.4em}h2{font-size:1.35em}section,aside,details{padding:20px;margin:18px 0;background:white;border:1px solid #d0dbd2;border-radius:11px}.block{margin:12px 0}figure{margin:16px 0;break-inside:avoid}figcaption{color:#40574a}.copy{white-space:pre-wrap}img{display:block;max-width:100%;height:auto;max-height:72vh;margin:12px auto}a{color:#205f4e}@media print{body{background:white}details{display:none}section{border:0;border-top:1px solid #ccc;border-radius:0}}'
    +'</style><main><h1>'+title+'</h1><p>'+esc(text(topic.scope))+'</p><details><summary>问答目录 · '+docs.length+'</summary><ol>'+toc+'</ol></details>'+content+'</main></html>';
}
