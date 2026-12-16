import test from'node:test';import assert from'node:assert/strict';
import{buildSnapshotFromWorkbook,candidateCacheState}from'../../server/ah/application.mjs';
import{workbook,line}from'../fixtures/contract-workbook.mjs';
const bytes=workbook(Array.from({length:90},(_,i)=>{
 const minutes=13*60+i*3,time=`${String(Math.floor(minutes/60)).padStart(2,'0')}:${String(minutes%60).padStart(2,'0')}:00`;
 return line(time,['DECHG','ZONAGE','CHG'][i%3],'P'+Math.floor(i/3),'T');
}));
test('candidate cache preserves source name, agency, parameters and independent returned objects',()=>{
 const a=buildSnapshotFromWorkbook(bytes,'first.xlsx','058');assert.equal(a.ok,true,JSON.stringify(a.error));
 const b=buildSnapshotFromWorkbook(bytes,'renamed.xlsx','058');assert.equal(b.ok,true);assert.equal(b.snapshot.sourceName,'renamed.xlsx');
 a.snapshot.summary.operations=-100;
 assert.notEqual(buildSnapshotFromWorkbook(bytes,'first.xlsx','058').snapshot.summary.operations,-100);
 const other=buildSnapshotFromWorkbook(bytes,'first.xlsx','05R');assert.equal(other.snapshot.agency.code,'05R');
 const custom=buildSnapshotFromWorkbook(bytes,'first.xlsx','058',{criteria:{zonageMinutes:27,loadingSeconds:142,unloadingSeconds:52,scoreTargetPercent:57}});
 assert.equal(custom.snapshot.performanceCriteria.zonageMinutes,27);assert.equal(buildSnapshotFromWorkbook(bytes,'first.xlsx','058').snapshot.performanceCriteria.zonageMinutes,30);
 for(let i=0;i<10;i++)assert.equal(buildSnapshotFromWorkbook(bytes,`cache-${i}.xlsx`,'058').ok,true);
 assert.deepEqual(candidateCacheState(),{entries:8,limit:8});
});
