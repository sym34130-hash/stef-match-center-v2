import test from 'node:test';
import assert from 'node:assert/strict';
import {calculatedCards,temperatureObservation} from '../server/ah/yellow-cards.mjs';
import {yellowCardStatus} from '../src/yellow-card-status.ts';

const opts={temperatureAvailable:true,referenceWindow:{kind:'all-import'},operationalDayStart:'13:00',agencyCode:'058'};
const at=(s=0)=>46336+s/86400;
function fixture(seconds=29,{n=15,start=14*3600,operators=['A'],repeat=1,partial=0,samePosition=false,days=1}={}){
 const rows=[],travels=[];
 for(let day=0;day<days;day++){
  const source=Array.from({length:n},(_,i)=>({sourceRow:rows.length+i+2,operator:operators[i%operators.length],serial:at(day*86400+start+seconds*n*i/(n-1)),operationType:'CHG',position:samePosition?'P':'P'+i,travelCode:'T',agencySegment:'058',segmentType:'EX',temperature:null,retained:true}));
  const all=[...source];for(let j=1;j<repeat;j++)all.push(...source.map(r=>({...r,sourceRow:0})));
  all.push(...source.slice(0,partial).map(r=>({...r,sourceRow:0})));
  all.forEach((r,i)=>r.sourceRow=rows.length+i+2);rows.push(...all);
  travels.push({travelCode:'T',operationalDate:Math.floor(at(day*86400+start)-13/24),eligible:true,excludedFromLoading:false,first:source[0].serial,last:source.at(-1).serial,positionRows:all.length,sourceRows:all.map(r=>r.sourceRow),secondsPerPosition:seconds/repeat});
 }
 return {raw:{base:{qualified:rows,loading:{travels}}}};
}
const loadingCards=result=>result.cards.filter(c=>c.reason==='Chargement à quai');
const count=(s,o)=>loadingCards(calculatedCards(fixture(s,o),opts)).length;
for(const seconds of [29,29.99,30,30.01,31])for(const start of [0,1,7,59,3600,14*3600,23*3600+59*60])for(const n of [15,16,30]){
 test(`loading strict boundary ${seconds}s, ${start}s origin, ${n} rows`,()=>assert.equal(count(seconds,{start,n}),seconds<30?1:0));
}
// These tests are systemically run by pnpm test, not private audit fixtures.
test('regression: 31-second duplicate rows cannot manufacture a loading card',()=>{
 for(const options of [{repeat:2},{partial:2}]){
  const r=calculatedCards(fixture(31,options),opts);assert.equal(loadingCards(r).length,0);assert.equal(r.unresolved[0].reason,'duplicate-sensitive-loading');
 }
 assert.equal(count(29,{n:8,repeat:2}),0);
});
test('duplicates invariant, legitimate operations on the same position, multi-day identity',()=>{
 assert.equal(count(29,{repeat:2}),1);assert.equal(count(29,{samePosition:true}),1);
 const cards=loadingCards(calculatedCards(fixture(29,{days:2}),opts));assert.equal(cards.length,2);assert.notEqual(cards[0].operationalDate,cards[1].operationalDate);
});
test('one qualified operator per exact travel/day, never an alphabetical choice',()=>{
 assert.equal(count(29,{operators:['B','A']}),0);
 const e=fixture(29,{days:2});e.raw.base.qualified.filter(r=>r.sourceRow>16).forEach(r=>r.operator='B');
 assert.deepEqual(loadingCards(calculatedCards(e,opts)).map(c=>c.playerName),['A','B']);
});
test('excluded/rejected or out-of-reference operations cannot justify a loading name',()=>{
 for(const mutate of [e=>e.raw.base.loading.travels[0].eligible=false,e=>e.raw.base.loading.travels[0].excludedFromLoading=true,e=>e.raw.base.qualified.forEach(r=>r.retained=false)]){
  const e=fixture();mutate(e);assert.equal(loadingCards(calculatedCards(e,opts)).length,0);
 }
 assert.equal(calculatedCards(fixture(),{...opts,referenceWindow:{kind:'clock',start:'22:00',endExclusive:'06:00'}}).cards.length,0);
});
test('source precision cannot turn an indistinguishable boundary into a certain offence',()=>{
 const r=calculatedCards(fixture(29.99999),opts);assert.equal(loadingCards(r).length,0);
 // At millisecond precision this rounds to the exact boundary, not a confirmed card.
 assert.notEqual(r.decisions.find(d=>d.category==='loading').status,'confirmed');
});
for(const [v,t,expected]of [[null,'z','missing'],['','s','missing'],[3,'n','recorded'],[-3,'n','recorded'],[0,'n','recorded'],[' ','s','invalid'],['NON','s','invalid'],[NaN,'n','invalid'],[7,'e','invalid']])test(`H classification ${String(v)} / ${t}`,()=>assert.equal(temperatureObservation(v,t),expected));
test('collective temperature: sanction admissible names only; one measurement protects all',()=>{
 const e=fixture();e.raw.base.loading.travels=[];
 e.raw.base.qualified=[{...e.raw.base.qualified[0],operationType:'DECHG',operator:'A',retained:false,temperature:null},{...e.raw.base.qualified[1],operationType:'DECHG',operator:'B',temperature:null}];
 const r=calculatedCards(e,opts);assert.deepEqual(r.cards.map(c=>c.playerName),['B']);assert.deepEqual(r.decisions[0].admissibleOperators,['B']);assert.equal(r.audit.matrix.temperatureAvailable,true);
 e.raw.base.qualified[0].retained=true;e.raw.base.qualified[1].temperature=3;
 assert.equal(calculatedCards(e,opts).cards.length,0);
});
test('temperature availability and loading availability remain independent',()=>{
 for(const available of [false,true]){
  const r=calculatedCards(fixture(),{...opts,temperatureAvailable:available});const ui=yellowCardStatus(r.audit);
  assert.equal(loadingCards(r).length,1);assert.equal(r.audit.matrix.temperatureCandidates,available?0:null);assert.equal(ui.temperature,available?'0':'Indisponible');assert.equal(ui.loading,'1');if(!available)assert.match(ui.notice,/indisponible/i);
 }
});
test('presentation distinguishes a fully verified zero from unavailable categories',()=>{
 const audit=calculatedCards(fixture(31),{...opts,temperatureAvailable:false}).audit;
 assert.match(yellowCardStatus(audit).empty,/catégories vérifiables/);
 const confirmed={...audit,matrix:{...audit.matrix,temperatureAvailable:true}};
 assert.equal(yellowCardStatus(confirmed).temperature,'0');assert.equal(yellowCardStatus(confirmed).empty,'Aucun carton jaune dans la plage active.');
});

test('Excel error is not a recorded temperature and does not protect the group',()=>{
 const e=fixture();e.raw.base.loading.travels=[];const op=e.raw.base.qualified[0];op.operationType='DECHG';op.temperature=7;
 const r=calculatedCards(e,{...opts,temperatureCellTypes:{[op.sourceRow]:'e'}});
 assert.equal(r.cards.filter(c=>c.operationType==='DECHG').length,1);assert.equal(r.decisions.find(d=>d.operationType==='DECHG').observations[0].state,'invalid');
});
test('a loading operator rejected on another day cannot suppress or inherit a qualified trip',()=>{
 const e=fixture(29,{days:2});e.raw.base.qualified.filter(r=>r.sourceRow>16).forEach(r=>{r.retained=false;r.operator='Z';});
 const r=calculatedCards(e,opts);assert.deepEqual(loadingCards(r).map(c=>c.playerName),['A']);
});

test('minimum rows and zero-duration loading remain ineligible',()=>{
 assert.equal(count(29,{n:14}),0);assert.equal(count(0),0);
});
test('real A:H qualification, exclusions, reintegration and read-time upgrade preserve other fields',async()=>{
 const {workbook}=await import('../tests/fixtures/contract-workbook.mjs');
 const {buildSnapshotFromWorkbook,refreshLocalYellowCards}=await import('../server/ah/application.mjs');
 const source=fixture();
 const refs=Array.from({length:70},(_,i)=>['A',at(13*3600+10800*i/69),'ZONAGE','REF'+i,'','058','EX','']);
 const ops=source.raw.base.qualified.map(r=>[r.operator,r.serial,r.operationType,r.position,r.travelCode,r.agencySegment,r.segmentType,'']);
 const bytes=workbook([...refs,...ops]);
 const build=params=>{const r=buildSnapshotFromWorkbook(bytes,'local.xlsx','058',params);assert.equal(r.ok,true);return r.snapshot;};
 const baseline=build({});assert.equal(baseline.yellowCards.length,1);
 assert.equal(build({excludedTravelCodes:['T']}).yellowCards.length,0);
 const excluded=build({loadingExclusions:['T']});assert.equal(excluded.yellowCards.length,0);assert.equal(excluded.summary.passRate,baseline.summary.passRate);
 assert.equal(build({receptionExclusions:{travels:[{code:'T'}]}}).yellowCards.length,1);
 assert.equal(build({}).yellowCards.length,1);
 const shuffled=buildSnapshotFromWorkbook(workbook([...refs,...ops].reverse()),'shuffled.xlsx','058').snapshot;
 assert.deepEqual(shuffled.yellowCards,baseline.yellowCards);
 const observed=fixture(29,{days:2});observed.raw.base.loading.travels=[];
 observed.raw.base.qualified.forEach(r=>{r.operationType='DECHG';r.temperature=r.sourceRow>16?3:null;});
 const days=calculatedCards(observed,opts).decisions;
 assert.equal(days.length,2);assert.notEqual(days[0].operationalDate,days[1].operationalDate);
 assert.ok(days[0].observations.every(o=>o.state==='missing'));assert.ok(days[1].observations.every(o=>o.state==='recorded'));

 const old=structuredClone(baseline);old.importedAt='2026-01-01T00:00:00Z';old.yellowCards=[{playerName:'WRONG',travelCode:'T',reason:'Pas de prise de temp',time:'14:00:00'}];delete old.yellowCardAudit.ruleVersion;
 const before=JSON.stringify(old);const refreshed=refreshLocalYellowCards(old,bytes,'058');assert.equal(JSON.stringify(old),before);
 assert.equal(refreshed.importedAt,old.importedAt);assert.deepEqual(refreshed.summary,old.summary);assert.deepEqual(refreshed.players,old.players);assert.deepEqual(refreshed.compositionPeriods,old.compositionPeriods);assert.equal(refreshed.yellowCards[0].playerName,'A');
 const missing=refreshLocalYellowCards(old,null,'058');assert.equal(missing.yellowCards.length,0);assert.equal(missing.yellowCardAudit.matrix.loadingAvailable,false);
});

test('Excel serial representations and millisecond endpoints preserve the strict threshold',()=>{
 for(const seconds of [29,29.99,30,30.01,31])for(const digits of [8,10,12]){
  const e=fixture(seconds);e.raw.base.qualified.forEach(r=>r.serial=Number(r.serial.toFixed(digits)));
  assert.equal(loadingCards(calculatedCards(e,opts)).length,seconds<30?1:0,`${seconds} / ${digits}`);
 }
});
