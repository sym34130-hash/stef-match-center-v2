import test from 'node:test';import assert from'node:assert/strict';import fs from'node:fs/promises';import os from'node:os';import path from'node:path';import {commitImport,recoverImport}from '../../server/import-storage.mjs';
test('Lot12 local storage recovers an interrupted Excel/snapshot pair without touching manual data',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'lot12-transaction-'));
 try{
 await commitImport(dir,'first.xlsx',Buffer.from('first Excel'),{version:'first'});await fs.writeFile(path.join(dir,'manual.json'),'manual unchanged');
 await fs.copyFile(path.join(dir,'latest.xlsx'),path.join(dir,'.v2-before-latest.xlsx'));await fs.copyFile(path.join(dir,'latest.json'),path.join(dir,'.v2-before-latest.json'));
 await fs.writeFile(path.join(dir,'.v2-import-pending.json'),JSON.stringify({'latest.xlsx':true,'latest.json':true}));
 await fs.writeFile(path.join(dir,'latest.xlsx'),'interrupted new workbook');
 await recoverImport(dir);assert.equal(await fs.readFile(path.join(dir,'latest.xlsx'),'utf8'),'first Excel');assert.deepEqual(JSON.parse(await fs.readFile(path.join(dir,'latest.json'),'utf8')),{version:'first'});assert.equal(await fs.readFile(path.join(dir,'manual.json'),'utf8'),'manual unchanged');
 await commitImport(dir,'second.xlsx',Buffer.from('second Excel'),{version:'second'});assert.equal(await fs.readFile(path.join(dir,'latest.xlsx'),'utf8'),'second Excel');
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
