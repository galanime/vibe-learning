import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { apiAgent, apiRequest, modelStore } from '../models.mjs';

async function withEndpoint(respond, run) {
  const server = http.createServer(respond);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const p = { url: 'http://127.0.0.1:' + server.address().port + '/v1', model: 'alias', apiKey: 'fixture' };
  try { await run(p); } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
}
function event(content, finish_reason) {
  return 'data: ' + JSON.stringify({ model:'resolved-test', choices:[{ delta:{ content }, finish_reason }] }) + '\n\n';
}
const ask = p => apiAgent(p, 'test', 'question', ()=>{}).done;

test('complete endpoint can be pasted; keys stay local and are not reused at a different address', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'model-store-'));
  try {
    const store = modelStore(root);
    const input = { provider:'custom', url:'https://test.example/v1/chat/completions/', model:'demo', apiKey:'fixture-secret' };
    store.save(input);
    assert.equal(store.active().url, 'https://test.example/v1');
    assert.equal(store.public().profiles.custom.hasKey,true);
    assert(!JSON.stringify(store.public()).includes('fixture-secret'));
    assert.equal((await stat(path.join(root,'_model-config.json'))).mode & 0o777, 0o600);
    assert.throws(()=>store.draft({...input, url:'https://other.example/v1', apiKey:''}), /重新输入/);
    store.save({...input, clearKey:true});
    assert(!String(await readFile(path.join(root,'_model-config.json'))).includes('fixture-secret'));
    assert.equal(store.public().profiles.custom.noAuth,true);
  } finally { await rm(root,{recursive:true,force:true}); }
});
test('provider model identity and finish reason are preserved across split UTF-8 packets', async () => {
  await withEndpoint((req,res)=>{
    assert.equal(req.url,'/v1/chat/completions'); assert.equal(req.headers.authorization, 'Bearer fixture');
    const buf=Buffer.from(event('小树','stop'));
    const cut=buf.indexOf(Buffer.from('树'))+1;
    res.write(buf.subarray(0,cut)); res.end(buf.subarray(cut));
  }, async p=>{ assert.deepEqual(await ask(p),{text:'小树',model:'resolved-test'}); });
});
test('unfinished and limited streams keep partial text and return reasons', async t=>{
  for (const [reason,code] of [[null,'api_incomplete'],['length','api_length'],['content_filter','api_filter']]) {
    await t.test(code, async()=>withEndpoint((req,res)=>res.end(event('已有内容',reason)),async p=>{
      const result=await ask(p);
      assert.equal(result.error,code); assert.equal(result.text,'已有内容');
    }));
  }
});
test('lists and responses expose actionable HTTP errors without echoing credentials', async t=>{
  for(const [status,code] of [[401,'api_auth'],[402,'api_balance'],[403,'api_permission'],[404,'api_not_found'],[429,'api_rate_limit'],[503,'api_unavailable']]) {
    await t.test(String(status),async()=>withEndpoint((req,res)=>{res.writeHead(status);res.end('fixture-secret');},async p=>{
      await assert.rejects(apiRequest(p,'models',null), e=>e.code===code && e.message.includes(String(status)) && !e.message.includes('fixture-secret'));
    }));
  }
});
