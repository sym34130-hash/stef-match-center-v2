import test from 'node:test';
import assert from 'node:assert/strict';
import {buildSnapshotFromWorkbook as direct} from '../server/ah-engine.mjs';
import {buildSnapshotFromWorkbook as worker,calculate,closeCalculationService} from '../server/calculation-service.mjs';
import {benchmarkWorkbook} from '../tests/fixtures/benchmark-workbook.mjs';
const stable=value=>JSON.parse(JSON.stringify(value,(key,v)=>key==='importedAt'?'IMPORT-TIME':v));
test('worker preserves every snapshot field, exclusions and criteria',async()=>{
 try {
  const bytes=benchmarkWorkbook(2);
  for(const params of [{},{criteria:{zonageMinutes:27,loadingSeconds:142,unloadingSeconds:52,scoreTargetPercent:57}},{excludedTravelCodes:['S000-FICTIF-CHG']}])
   assert.deepEqual(stable(await worker(bytes,'synthetic.xlsx','058',params)),stable(direct(bytes,'synthetic.xlsx','058',params)));
 } finally {await closeCalculationService();}
});
test('bounded worker queue refuses excess work, drains in order and stays usable',async()=>{
 try {
  const bytes=benchmarkWorkbook(2),order=[];
  const tasks=Array.from({length:4},(_,n)=>worker(bytes,'queue-'+n+'.xlsx','058').then(result=>{assert.equal(result.ok,true);order.push(n);}));
  await assert.rejects(worker(bytes,'excess.xlsx','058'),{status:503,code:'CALCULATION_UNAVAILABLE'});
  await Promise.all(tasks);assert.deepEqual(order,[0,1,2,3]);
  assert.equal((await worker(Buffer.from('invalid'),'invalid.xlsx','058')).ok,false);
  assert.equal((await worker(bytes,'after-error.xlsx','058')).ok,true);
 } finally {await closeCalculationService();}
});
test('worker error rejects the task without hanging later calculations',async()=>{
 try {
  await assert.rejects(calculate('unknown'),/not a function/);
  assert.equal((await worker(benchmarkWorkbook(1),'recovery.xlsx','058')).ok,true);
 } finally {await closeCalculationService();}
});

test('upload capacity is reserved before parsing and released exactly once',async()=>{
 const {importAdmission}=await import('../server/import-admission.mjs');
 const {EventEmitter}=await import('node:events');let parsed=0;
 const gate=importAdmission((req,res,next)=>{parsed++;next();},2);
 const response=()=>({set(){},status(code){this.code=code;return this;},json(){}});
 const a=new EventEmitter(),b=new EventEmitter(),c=new EventEmitter(),r=response();
 gate(a,response(),()=>{});gate(b,response(),()=>{});gate(c,r,()=>assert.fail('Capacity must be reserved before parsing'));
 assert.equal(r.code,503);assert.equal(parsed,2);
 a.emit('aborted'); // Already parsed and processing: do not free early.
 gate(c,r,()=>assert.fail('Disconnected processing still occupies its slot'));assert.equal(parsed,2);
 a.releaseImport();a.releaseImport();gate(c,response(),()=>{});assert.equal(parsed,3);
 b.releaseImport();c.releaseImport();
});

test('decoded workbook reuse never reuses data after an in-place byte change',async()=>{
 const {operationalWorkbook}=await import('../server/ah/workbook-source.mjs');
 const bytes=benchmarkWorkbook(1),source=operationalWorkbook(bytes);
 assert.equal(operationalWorkbook(bytes),source);
 bytes.fill(0);
 assert.throws(()=>operationalWorkbook(bytes));
});

test('missing PDF targets do not request an impossible Excel recovery or invent zero',async()=>{
 const {hasRecoveredPdfTargets}=await import('../server/snapshot-refresh.mjs');
 const previous={punctuality:{arrivalPunctuality:81}};
 assert.equal(hasRecoveredPdfTargets(previous,null),false);
 assert.equal(hasRecoveredPdfTargets(previous,{punctuality:{arrivalPunctuality:81}}),false);
 assert.equal(hasRecoveredPdfTargets(previous,{punctualityTargets:{arrivalPunctuality:null}}),false);
 assert.equal(hasRecoveredPdfTargets(previous,{punctualityTargets:{arrivalPunctuality:97}}),true);
 assert.equal(hasRecoveredPdfTargets({...previous,punctualityTargets:{arrivalPunctuality:97}},{punctualityTargets:{arrivalPunctuality:97}}),false);
 assert.deepEqual(previous,{punctuality:{arrivalPunctuality:81}});
});
