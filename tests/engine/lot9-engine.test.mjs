import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as XLSX from 'xlsx';
import { buildLot9Analysis, validateLot9Contract, validateLot9Registry } from '../../server/ah/business-contract.mjs';
import { evaluateScoreRules } from '../../server/score-rules.mjs';
const config = JSON.parse(fs.readFileSync(new URL('../../config/operational-profiles.json', import.meta.url))).qfc058;
const contract = () => ({ version: 1, revision: 1, actor: 'local-test', evidence: 'synthetic contract',
  effectiveFrom: '2026-11-10', effectiveTo: '2026-11-10',
  config: { ...structuredClone(config), dzPivotScope: 'retained-import', operatorMinimumOperations: 1, operatorMinimumDurationSeconds: 1 },
  targets: { loadingTargetSeconds: 165, unloadingTargetSeconds: 60, zonageMinutes: 30 },
  dzValidation: { status: 'validated-local', scope: 'retained-import', evidence: 'synthetic scope test', window: structuredClone(config.analysisWindow) },
  clientExclusions: { state: 'confirmed-none', actor: 'local-test', evidence: 'synthetic absence' } });
const line = (time, type, pos, travel = 'X1', date = '2026-11-10') => ['A', (Date.parse(`${date}T${time}Z`) - Date.UTC(1899, 11, 30)) / 86400000, type, pos, travel, '058', 'EX', ''];
const book = rows => { const b=XLSX.utils.book_new(); XLSX.utils.book_append_sheet(b,XLSX.utils.aoa_to_sheet([
  ['Opérateur', "Date/Heure de début d'opération", "Type d'opération", 'N° Position', 'Code Voyage', 'Agence Segment', 'Type Segment', 'Température saisie'],...rows]),'Données'); return XLSX.write(b,{type:'buffer',bookType:'xlsx'}); };
const reception = travel => Array.from({length:15},(_,i)=>line(`13:${String(i).padStart(2,'0')}:00`,'DECHG',`${travel}-${i}`,travel));

test('Lot9: scope and window must be attested; raw KPI cannot bypass the gate',()=>{
 const c=contract(),b=book([line('13:00:00','DECHG','P'),line('13:10:00','ZONAGE','P')]);
 assert.equal(buildLot9Analysis(b,c).metrics.passRate.value,100);
 c.dzValidation.status='unknown'; assert.equal(buildLot9Analysis(b,c).metrics.passRate.value,null);
 c.dzValidation.status='validated-local'; c.config.analysisWindow={kind:'clock',start:'06:00',endExclusive:'13:01'};
 assert.equal(buildLot9Analysis(b,c).metrics.passRate.status,'blocked-unvalidated-window');
 c.dzValidation.window.start='99:00'; assert.throws(()=>validateLot9Contract(c));
});
test('Lot9: unknown clients block, configured facts exclude only exact dated trips',()=>{
 const b=book([...reception('X1'),...reception('X10')]),c=contract();
 assert.equal(buildLot9Analysis(b,c).reception.total,2);
 c.clientExclusions={state:'unknown'}; assert.equal(buildLot9Analysis(b,c).metrics.unloadingPercent.value,null);
 c.clientExclusions={state:'configured',actor:'a',evidence:'source journal',excludedClients:['C1'],facts:[
  {agencyCode:'058',operationalDate:'2026-11-10',travelCode:'X1',clientId:'C1',source:'journal:1'},
  {agencyCode:'058',operationalDate:'2026-11-10',travelCode:'X10',clientId:'C2',source:'journal:2'}]};
 const r=buildLot9Analysis(b,c);assert.equal(r.reception.total,1);assert.equal(r.reception.won,1);
 assert.equal(r.reception.travels.find(t=>t.travelCode==='X1').excludedByClient,true);
 assert.equal(r.metrics.unloadingPercent.value,100);
 c.clientExclusions.facts.pop();assert.equal(buildLot9Analysis(b,c).metrics.unloadingPercent.value,null);
});
test('Lot9: client facts cannot come from another agency or overlap',()=>{
 const c=contract();c.clientExclusions={state:'configured',actor:'a',evidence:'e',excludedClients:[],facts:[
 {agencyCode:'01K',operationalDate:'2026-11-10',travelCode:'X',clientId:'C',source:'s'}]};assert.throws(()=>validateLot9Contract(c));
 assert.throws(()=>validateLot9Registry([contract(),contract()]),/chevauchantes/);
});
test('Lot9: sentinel 0 is blocked even with a single travel; empty temperature is not a card',()=>{
 const r=buildLot9Analysis(book([line('13:00:00','DECHG','0'),line('13:10:00','ZONAGE','0')]),contract());
 assert.equal(r.metrics.possessionPercent.value,null);assert.equal(r.metrics.possessionPercent.status,'blocked-sentinel-position');assert.equal(r.missing.yellowCards,null);
});
test('Lot9: invalid rows or wrong effect period block every numeric KPI',()=>{
 const c=contract(),rows=[line('13:00:00','DECHG','P'),line('13:10:00','ZONAGE','P'),['A','bad','CHG','Q','X','058','EX','']];
 assert.ok(Object.values(buildLot9Analysis(book(rows),c).metrics).every(m=>m.value===null));
 c.effectiveFrom='2026-11-11';c.effectiveTo='2026-11-11';assert.ok(Object.values(buildLot9Analysis(book(rows.slice(0,2)),c).metrics).every(m=>m.value===null));
});
test('Lot9: arrival precedes selected window; reused codes have separate operational dates',()=>{
 const c=contract();c.effectiveTo='2026-11-11';
 const b=book([line('12:52:00','CHG','P'),line('13:05:00','CHG','Q'),line('14:00:00','CHG','R','X1','2026-11-11'),line('14:10:00','CHG','S','X1','2026-11-11')]);
 const r=buildLot9Analysis(b,c); // operational day starts at 13:00; 12:52 belongs to previous day
 assert.equal(r.sourceBlock,'blocked-effective-period');
 c.effectiveFrom='2026-11-09';c.config.analysisWindow={kind:'clock',start:'14:05',endExclusive:'22:31'};
 assert.equal(buildLot9Analysis(b,c).operations.arrivals.length,0);
});
test('Lot9: supplied thresholds cannot silently override the versioned targets',()=>{
 const c=contract(),b=book([line('13:00:00','DECHG','P'),line('13:20:00','ZONAGE','P')]);
 assert.equal(buildLot9Analysis(b,c,{zonageMinutes:1}).metrics.passRate.value,100);
});
test('Lot9: score 2 to 6 uses historical rules in memory, no official write',()=>{
 const ids=['passRate','loadingPercent','unloadingPercent','possessionPercent','arrivalPunctuality','departurePunctuality'];
 for (const target of [45,50,60,70,57]) for(let count=2;count<=6;count++) {
  const s={agency:{code:'058'},match:{date:'2026-11-10'},operationalScore:{indicators:{passRate:80,loadingPercent:80,unloadingPercent:80,possessionPercent:80}}};
  const rules={version:1,indicators:ids.slice(0,count).map(id=>({id,targetPercent:null,goalsFor:1,goalsAgainst:1}))};
  const r=evaluateScoreRules(s,rules,target);assert.equal(r.indicators.length,count);
  if(count<=4)assert.equal(r.goalsFor,count);else assert.equal(r.status,'unavailable');
  s.dailyIndicators={agencyCode:'058',referenceDate:'2026-11-09',punctuality:{arrivalPunctuality:80,departurePunctuality:80}};
  const withPdf=evaluateScoreRules(s,rules,target);assert.equal(withPdf.status,'available');assert.equal(withPdf.goalsFor,count);
  assert.equal(s.operationalScore.indicators.passRate,80);
 }
});

test('Lot9: loading minimum rows, exclusions and reused travel dates retain their identities',()=>{
 const c=contract();c.effectiveTo='2026-11-11';
 const loading=(date,code,n)=>Array.from({length:n},(_,i)=>line(`14:${String(i).padStart(2,'0')}:00`,'CHG',`${code}-${i}`,code,date));
 const b=book([...loading('2026-11-10','X1',15),...loading('2026-11-11','X1',15),...loading('2026-11-10','SHORT',14)]);
 const r=buildLot9Analysis(b,c);assert.equal(r.loading.eligible,2);assert.equal(r.loading.travels.filter(t=>t.travelCode==='X1').length,2);
 assert.deepEqual(r.loading.travels.find(t=>t.travelCode==='SHORT').exclusionReasons,['below-minimum-rows']);
 assert.equal(buildLot9Analysis(b,c,{loadingExcludedTravelCodes:['X1']}).loading.eligible,0);
 assert.equal(r.operations.arrivals.filter(t=>t.travelCode==='X1').length,2);
});
test('Lot9: extra sheets and calculated columns cannot alter the candidate',()=>{
 const c=contract(),b=book([line('13:00:00','DECHG','P'),line('13:10:00','ZONAGE','P')]);
 const x=XLSX.read(b,{type:'buffer'});x.Sheets['Données'].I1={t:'s',v:'DZ'};x.Sheets['Données'].I2={t:'n',v:999};
 XLSX.utils.book_append_sheet(x,XLSX.utils.aoa_to_sheet([['passRate',0],['client','invented']]),'TCD PPT');
 const altered=XLSX.write(x,{type:'buffer',bookType:'xlsx'});
 assert.deepEqual(buildLot9Analysis(b,c),buildLot9Analysis(altered,c));
});
test('Lot9: multiple trips and previous-day zonage keep possession unavailable',()=>{
 const c=contract();c.effectiveTo='2026-11-11';
 const r=buildLot9Analysis(book([line('13:00:00','DECHG','P','X1'),line('13:00:00','DECHG','P','X2'),line('13:10:00','ZONAGE','P')]),c);
 assert.equal(r.metrics.possessionPercent.value,null);
 const cross=buildLot9Analysis(book([line('13:00:00','DECHG','P'),line('13:10:00','ZONAGE','P','X1','2026-11-11')]),c);
 assert.equal(cross.metrics.possessionPercent.value,null);
});
