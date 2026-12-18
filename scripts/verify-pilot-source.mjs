import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

// Review the actual publication set, including untracked files during preparation.
const files=execFileSync('git',['ls-files','--cached','--others','--exclude-standard','-z'],{encoding:'utf8'}).split('\0').filter(Boolean);
const problems=[];
for(const name of new Set(files)){
  if(/(?:^|\/)(?:data|artifacts|node_modules|test-results|playwright-report)(?:\/|$)|\.(?:xlsx|pdf|patch|log)$/.test(name))problems.push(name+': forbidden artifact');
  const stat=fs.lstatSync(name);if(stat.isSymbolicLink()){problems.push(name+': symlink');continue;}
  if(!/\.(?:mjs|js|ts|tsx|json|yaml|yml|md|html|txt)$/.test(name)&&!path.basename(name).startsWith('.env'))continue;
  const text=fs.readFileSync(name,'utf8');
  if(/\/Users\/|\.codex\/stef-local-evidence|LOCAL-(?:AH|14|058)/.test(text))problems.push(name+': local recipe/private path');
  if(/(?:github_pat_|ghp_)[A-Za-z0-9_]{20,}/.test(text))problems.push(name+': possible token');
}
assert.deepEqual(problems,[]);
const entry=fs.readFileSync('server/index.mjs','utf8');
assert.match(entry,/from "\.\/calculation-service\.mjs"/);
assert.doesNotMatch(entry,/from "\.\/ah-engine\.mjs"/);
assert.match(fs.readFileSync('server/calculation-worker.mjs','utf8'),/from '\.\/ah-engine\.mjs'/);
assert.doesNotMatch(entry,/from "\.\/lot12-engine-bridge\.mjs"|prepareLocalCopy/);
assert.equal(fs.existsSync('server/agencies.json'),false);
assert.equal(fs.existsSync('public/excel-donnees-original.png'),false);
console.log('Publication source check PASS: '+files.length+' source files, no real import, no recipe credential, no private path.');
