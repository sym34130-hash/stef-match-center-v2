import test from 'node:test';
import assert from 'node:assert/strict';
import {calculatedCards} from '../server/ah/yellow-cards.mjs';
import {yellowCardStatus} from '../src/yellow-card-status.ts';
const opts={temperatureAvailable:true,referenceWindow:{kind:'all-import'},operationalDayStart:'13:00',agencyCode:'058'};
const row=(operator='A',operationType='DECHG',temperature=null,changes={})=>({sourceRow:2,operator,operationType,temperature,travelCode:'T',serial:46336+14/24,retained:true,position:'P',agencySegment:'058',segmentType:'EX',...changes});
const run=(rows,options={})=>calculatedCards({raw:{base:{qualified:rows.map((r,i)=>({...r,sourceRow:i+2})),loading:{travels:[]}}}},{...opts,...options});
for(const type of ['CHG','DECHG'])for(const [temp,valid] of [[null,false],[undefined,false],['',false],[4,true],[-20,true],[0,true],[' ',false],['NON',false],[NaN,false],[Infinity,false]]){
 test(`${type} collective numeric presence ${String(temp)}`,()=>{
  const r=run([row('A',type,temp)]);assert.equal(r.cards.length,type==='DECHG'&&!valid?1:0);assert.equal(r.audit.matrix.temperatureAvailable,true);
  if(type==='DECHG'&&!valid){assert.equal(r.cards[0].playerName,'A');assert.equal(r.cards[0].operationType,type);}
 });
}
for(const type of ['CHG','DECHG']){
 test(`${type}: recipients follow the DECHG-only scope when no measurement exists`,()=>{
  const r=run(['C','A','B'].map(op=>row(op,type)));assert.deepEqual(r.cards.map(c=>c.playerName),type==='DECHG'?['A','B','C']:[]);assert.equal(r.audit.byReason.temperature,type==='DECHG'?3:0);assert.equal(r.decisions.length,type==='DECHG'?1:0);
 });
 test(`${type}: a partial measurement protects every participant, even from a rejected operator`,()=>{
  for(const reason of ['operator-threshold','operator-reference-missing','reception-not-first-minute']){
   const r=run([row('A',type),row('B',type),row('C',type,0,{retained:false,reason})]);assert.equal(r.cards.length,0);if(type==='DECHG')assert.equal(r.decisions[0].reason,'collective-temperature-recorded');
  }
 });
 test(`${type}: rejected participants do not receive a card but their invalid reading does not protect others`,()=>{
  const r=run([row('B',type),row('A',type,'NON',{retained:false,reason:'operator-threshold'})]);assert.deepEqual(r.cards.map(c=>c.playerName),type==='DECHG'?['B']:[]);
 });
 test(`${type}: no eligible operator means a recorded absence without invented personal responsibility`,()=>{
  const r=run([row('A',type,null,{retained:false,reason:'operator-threshold'})]);assert.equal(r.cards.length,0);assert.equal(r.unresolved.length,type==='DECHG'?1:0);if(type==='DECHG'){assert.equal(r.unresolved[0].reason,'temperature-no-admissible-operator');assert.match(yellowCardStatus(r.audit).notice,/pas d’opérateur admissible/);}
 });
}
test('CHG is excluded and a CHG reading never satisfies the DECHG obligation',()=>{
 const r=run([row('A','CHG',3),row('A','DECHG')]);assert.equal(r.cards.length,1);assert.equal(r.cards[0].operationType,'DECHG');
 const missing=run([row('A','CHG'),row('A','DECHG')]);assert.equal(missing.cards.length,1);assert.equal(missing.cards[0].operationType,'DECHG');
});
test('measurements never cross travel codes',()=>{
 const r=run([row('A'),row('B','DECHG',3,{travelCode:'OTHER'})]);assert.deepEqual(r.cards.map(c=>c.travelCode),['T']);
});
test('days are independent; tomorrow cannot hide a missing measurement today',()=>{
 const r=run([row('A'),row('A','DECHG',3,{serial:46337+14/24})]);assert.equal(r.cards.length,1);assert.equal(r.cards[0].operationalDate,'2026-11-10');assert.equal(r.decisions.length,2);
 const missing=run([row('A'),row('A','DECHG',null,{serial:46337+14/24})]);assert.equal(missing.cards.length,2);
});
test('night window and midnight keep the configured operational day; reference-window limits hold',()=>{
 const options={referenceWindow:{kind:'clock',start:'22:00',endExclusive:'06:00'},operationalDayStart:'21:30'};
 const at=s=>46336+s/24;
 assert.equal(run([row('A','DECHG',null,{serial:at(23)}),row('B','DECHG',3,{serial:at(25),retained:false})],options).cards.length,0);
 const outside=run([row('A','DECHG',null,{serial:at(23)}),row('B','DECHG',3,{serial:at(21)})],options);assert.equal(outside.cards.length,1);
});
test('duplicate rows do not multiply sanctions, and reordered input does not change identities',()=>{
 const source=[row('B'),row('A'),row('B','CHG'),row('A','CHG')];const once=run(source),repeated=run([...source,...source,...source].reverse());assert.deepEqual(repeated.cards,once.cards);
 assert.equal(new Set(repeated.cards.map(c=>[c.playerName,c.travelCode,c.operationalDate,c.operationType].join('|'))).size,2);
});
test('global exclusions apply to both operations; reintroduction restores the same rule',()=>{
 const source=[row('A'),row('A','CHG')];assert.equal(run(source.map(r=>({...r,retained:false,reason:'travel-exclusion'}))).cards.length,0);assert.equal(run(source).cards.length,1);
});
test('missing H means unavailable, while valid H and satisfied obligation means a verified zero',()=>{
 const absent=run([row()],{temperatureAvailable:false});assert.equal(absent.cards.length,0);assert.equal(absent.audit.matrix.temperatureCandidates,null);assert.equal(yellowCardStatus(absent.audit).temperature,'Indisponible');
 const satisfied=run([row('A','DECHG',0)]);assert.equal(yellowCardStatus(satisfied.audit).temperature,'0');assert.equal(satisfied.audit.temperatureStatus,'available');
});
test('an Excel error is not a valid reading even when its numeric error code is finite',()=>{
 const r=run([row('A','DECHG',7)],{temperatureCellTypes:{2:'e'}});assert.equal(r.cards.length,1);assert.equal(r.decisions[0].observations[0].state,'invalid');
});
test('empty codes and non-transport operations cannot manufacture a voyage sanction',()=>{
 assert.equal(run([row('A','DECHG',null,{travelCode:''}),row('A','ZONAGE')]).cards.length,0);
});
test('the agency identity comes from the import context, never Agence Segment',()=>{
 const r=run([row('A','DECHG',null,{agencySegment:'07M'})],{agencyCode:'01K'});assert.equal(r.decisions[0].agencyCode,'01K');assert.equal(r.cards[0].travelCode,'T');
});
