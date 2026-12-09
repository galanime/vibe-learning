import test from 'node:test';
import assert from 'node:assert/strict';
import { studyDeck, updateReview, projectExport, calendarDay } from '../study.mjs';

const day = new Date(2026,11,30,22);
const topic = { title:'如何区分观察和推断？', sources:[{path:'/private/sample'},{url:'https://example.org/guide'}] };
const text = {t:'text',md:'观察是直接记录到的现象。'};
const questions = [
  {id:'a',q:'观察是什么？',blocks:[text]},
  {id:'b',q:'怎样验证推断？',thread:'branch',anchor:{qa:'a',text:'记录'},blocks:[text]},
  {id:'c',q:'我自己的复述',thread:'recall',retell:{qa:'a'},blocks:[text]},
  {id:'d',q:'追问复述',thread:'recall',blocks:[text]},
  {id:'e',q:'还没写完',interrupted:true,blocks:[text]},
  {id:'f',q:'课程笔记',lesson:{part:'learn'},blocks:[text]}
];

test('review excludes interrupted, lesson and retell turns and surfaces due before new', () => {
  assert.equal(studyDeck(topic,questions,{},day).total,2);
  const deck = studyDeck(topic,questions,{b:{due:'2026-12-29',at:'t',note:'我的笔记'}},day);
  assert.equal(deck.card.id,'b');
  assert.equal(deck.card.anchor,'记录');
  assert.equal(deck.card.lastNote,'我的笔记');
  assert.equal(deck.fresh,1);
});

test('schedule uses local calendar days across year end; stale clients cannot replace the next card', () => {
  const first=studyDeck(topic,questions,{},day);
  const input={id:'a',stamp:'',days:3,note:'  我的解释  '};
  const {records}=updateReview({},first.card,input,day);
  assert.equal(records.a.due,'2027-01-02');
  assert.equal(records.a.note,'我的解释');
  const next=studyDeck(topic,questions,records,day);
  assert.equal(next.card.id,'b');
  assert.equal(updateReview(records,next.card,input,day).status,409);
  assert.equal(updateReview({},first.card,{...input,days:99},day).status,400);
  assert.equal(calendarDay(day,1),'2026-12-31');
});

test('exports preserve question lineage, legacy extra blocks, review notes, and limit snapshot scope', () => {
  const qs = structuredClone(questions);
  qs[1].extra = [{blocks:[{t:'view',kind:'tree',root:{name:'原始记录',children:[{name:'新证据'}]}}]}];
  const records={a:{note:'自述',due:'2027-01-02'}};
  const md=projectExport('md',topic,qs,records);
  for (const expected of ['源自第 1 问','自述','原始记录','新证据','https://example.org/guide']) assert.ok(md.includes(expected));
  assert.ok(!md.includes('/private/sample'));
  const snapshot=JSON.parse(projectExport('json',topic,qs,records));
  assert.deepEqual(Object.keys(snapshot).sort(),['format','questions','review','topic','version']);
  assert.deepEqual(snapshot.questions,qs);
});
test('offline handout uses internal question links and self-contained diagrams', () => {
  const q = {...questions[0],blocks:[{t:'view',kind:'draw',title:'关系图',svg:'<svg viewBox="0 0 100 60"><rect width="20" height="20"/></svg>'}]};
  const html=projectExport('html',topic,[q,questions[1]],{});
  assert.ok(html.includes('href="#q-1"'));
  assert.ok(html.includes('data:image/svg+xml;base64,'));
  assert.ok(!html.includes('/private/sample'));
});

test('text and offline handouts and the review answer retain legacy diagram content', () => {
  const blocks = [
    {kind:'web',center:{name:'中心概念'},links:[{rel:'needs',name:'前置条件'}]},
    {kind:'analogy',source:'仓库',pairs:[{real:'缓存',like:'货架'}],breaks:'不会自动补货'},
    {kind:'layers',layers:[{name:'传输层',note:'确认顺序'}]},
    {kind:'instance',rows:[{label:'端口',value:4178}]},
    {kind:'instance',code:'const limit = 42;',marks:[{line:1,note:'上限'}]},
    {kind:'timeline',events:[{when:'1999',what:'诞生',note:'起点'}]},
    {kind:'scale',unit:'米',items:[{name:'高',value:1.5}],log:true},
    {kind:'flow',actors:[{id:'a',name:'发送方'},{id:'b',name:'接收方'}],steps:[{from:'a',to:'b',title:'传输'}]},
    {kind:'formula',tex:'x',parts:[{sym:'x',means:'未知量'}]},
  ].map(b=>({t:'view',...b}));
  const docs = [{id:'legacy',q:'讲解',blocks}];
  const expected = ['中心概念','前置条件','货架','不会自动补货','传输层','4178','const limit = 42;','上限','1999','诞生','1.5 米','对数刻度','发送方 → 接收方','未知量'];
  for (const result of [projectExport('md',topic,docs,{}), projectExport('html',topic,docs,{}), studyDeck(topic,docs,{}).card.answer]) {
    for (const part of expected) assert.ok(result.includes(part),part);
  }
});

test('revisiting a card orally preserves the last written reflection', () => {
  const records = {a:{at:'first',due:'2026-12-29',note:'我写的解释'}};
  const {card} = studyDeck(topic,questions,records,day);
  const result = updateReview(records,card,{id:card.id,stamp:card.stamp,note:'  ',days:1},day);
  assert.equal(result.records.a.note,'我写的解释');
  assert.equal(result.records.a.due,'2026-12-31');
});

test('offline layered diagrams export one captioned image per step with exclusive layers hidden', () => {
  const svg = '<svg viewBox="0 0 10 10"><g data-step="2-2"></g><g data-step="3"></g><text data-say="2">解释</text></svg>';
  const docs = [{id:'diagram',q:'分三步',blocks:[{t:'view',kind:'steps',svg,steps:[{md:'准备'},{md:'经过'},{md:'结束'}]}]}];
  const html = projectExport('html',topic,docs,{});
  const images = [...html.matchAll(/src="data:image\/svg\+xml;base64,([^"]+)"/g)].map(m => Buffer.from(m[1],'base64').toString());
  assert.equal(images.length,3);
  const css = images.map(s=>s.match(/<style>(.*?)<\/style>/s)[1]);
  assert.match(css[0],/\[data-step="2-2"\].*display:none/);
  assert.ok(!css[1].includes('[data-step="2-2"]'));
  assert.match(css[2],/\[data-step="2-2"\].*display:none/);
  assert.match(css[2],/\[data-say="2"\]\{opacity:\.5\}/);
  for (const [i,label] of ['准备','经过','结束'].entries()) assert.ok(html.includes('第 '+(i+1)+' 步 · '+label));
});
