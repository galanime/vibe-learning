// Run the existing desktop and phone interaction suite against a fresh, synthetic learning topic.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'vibe-ux-'));
try {
  const dir=path.join(tmp,'demo');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir,'topic.json'),JSON.stringify({
    slug:'demo', title:'怎样区分观察和推断？', scope:'用例子比较观察与推断',
    learner:'第一次学习证据推理的读者', brief:'观察是记录，推断需要理由。', starters:['什么是观察？','怎么验证推断？']
  }));
  const result=spawnSync(process.execPath,[fileURLToPath(new URL('../check.mjs',import.meta.url)),dir],{stdio:'inherit'});
  if (result.error) throw result.error;
  process.exitCode=result.status ?? 1;
} finally { fs.rmSync(tmp,{recursive:true,force:true}); }
