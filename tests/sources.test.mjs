import test from 'node:test';
import assert from 'node:assert/strict';
import { studyDeck } from '../study.mjs';

test('study reference drawer exposes only display fields and valid web links', () => {
  const refs = [
    {url:'https://example.org/notes?q=tree#part',note:'  说明\n与示例  ',internal:'private'},
    {url:'http://docs.example/one'},
    {path:'/private/lab/旧材料/课堂.pdf',note:'源自 /private/lab/旧材料'},
    {path:'C:\\Private\\课堂\\outline.md'},
    {url:'javascript:alert(1)'},{url:'https://name:pwd@example.org'},{url:'file:///private/ignored'},
    {path:'/'},null
  ];
  const {sources,card} = studyDeck({sources:refs},[],{});
  assert.equal(card,null);
  assert.deepEqual(sources,[
    {kind:'web',domain:'example.org',href:'https://example.org/notes?q=tree#part',note:'说明 与示例'},
    {kind:'web',domain:'docs.example',href:'http://docs.example/one',note:''},
    {kind:'file',name:'课堂.pdf'},{kind:'file',name:'outline.md'}
  ]);
});

test('legacy or empty projects have an empty display list', () => {
  for (const sources of [undefined,null,[],{},[{url:'not a URL'}]]) {
    assert.deepEqual(studyDeck({sources},[],{}).sources,[]);
  }
});
