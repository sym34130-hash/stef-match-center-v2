import test from 'node:test';import assert from 'node:assert/strict';
import {buildLot11Snapshot,candidateExport} from '../../server/ah/snapshot-contract.mjs';import {compareZonage}from '../../server/ah/numerics.mjs';
import {snapshotContractErrors} from './support/lot11-contract-test-helper.mjs';
import {matchExportAwards}from '../../server/match-export-model.mjs';
import {meta,contract,refs,line,workbook,trip,source,approved} from '../fixtures/contract-workbook.mjs';
test('Lot11: second-inclusive boundary and historical minute granularity are separate',()=>{
 const at=s=>(Date.parse('2026-11-10T13:00:00Z')-Date.UTC(1899,11,30))/86400000+s/86400;
 assert.deepEqual([1799,1800,1801].map(n=>compareZonage(at(0),at(n),30,{granularity:'second'}).won),[true,true,false]);
 assert.equal(compareZonage(at(0),at(1801),30).won,true); // Heure 2 truncates to minute, deliberately preserved
 assert.equal(compareZonage(at(0),at(1800),30,{arithmetic:'excel-fraction-parity'}).won,false);
});
test('Lot11: runtime Snapshot structure follows types.ts; no invented certification',()=>{
 const r=buildLot11Snapshot(source(),contract(),refs(),{metadata:meta});
 assert.deepEqual(snapshotContractErrors(r.snapshot),[]);assert.equal(r.snapshot.candidate.approvalStatus,'pending-business-approval');
 assert.equal(r.snapshot.summary.passRate,null);assert.throws(()=>candidateExport(r,{}),/blocked/);
 assert.equal(r.snapshot.yellowCardAudit.sourceAvailable,false);assert.equal(Array.isArray(r.snapshot.yellowCards),true);
 assert.ok(r.snapshot.positions.every(p=>typeof p.id==='string'&&Array.isArray(p.operators)));
 assert.ok(r.snapshot.coach.alerts.length);assert.equal(r.snapshot.causerie.length,5);
 const broken=structuredClone(r.snapshot);broken.coach.alerts=null;assert.ok(snapshotContractErrors(broken).length>0);
});
test('Lot11: dated client exclusions drive global, tables and hour totals identically',()=>{
 const c=contract();c.clientExclusions={state:'configured',actor:'synthetic',evidence:'dated-client-fixture',excludedClients:['OUT'],facts:[
  {agencyCode:'058',operationalDate:'2026-11-10',travelCode:'A',clientId:'OUT',source:'fixture'},
  {agencyCode:'058',operationalDate:'2026-11-10',travelCode:'B',clientId:'IN',source:'fixture'},
  {agencyCode:'058',operationalDate:'2026-11-11',travelCode:'A',clientId:'IN',source:'fixture'}]};
 const r=buildLot11Snapshot(workbook([...trip('A'),...trip('B','14'),...trip('A','13','2026-11-11')]),c,refs(),{metadata:meta});
 const s=r.snapshot;assert.deepEqual(snapshotContractErrors(s),[]);assert.equal(s.unloadingQuality.eligibleTrips,2);
 assert.equal(s.unloadingHourlyAnalysis.items.reduce((n,h)=>n+h.travelCount,0),2);
 assert.equal(s.unloadingDuelQuality.duels.length,2);assert.equal(s.unloadingQuality.targetedPercent,100);
 assert.deepEqual(s.unloadingHourlyAnalysis.items.map(h=>h.travelCodes),[['B'],['A']]);
 c.clientExclusions.facts.pop();const partial=buildLot11Snapshot(workbook([...trip('A'),...trip('B','14'),...trip('A','13','2026-11-11')]),c,refs(),{metadata:meta});
 assert.equal(partial.snapshot.unloadingQuality,undefined);assert.equal(partial.snapshot.unloadingHourlyAnalysis,undefined);assert.deepEqual(snapshotContractErrors(partial.snapshot),[]);
});
test('Lot11: manual state survives exactly; cross-agency/date state and client facts are rejected',()=>{
 const state={agencyCode:'058',matchDate:'2026-11-10',revision:4,plan:{team:'Consigne terrain',redCards:'Fait saisi',attachments:{midfield:['data:image/png;base64,fixture']}}},before=JSON.stringify(state);
 const r=buildLot11Snapshot(source(),contract(),refs(),{metadata:meta,manualState:state});assert.equal(JSON.stringify(r.manualState),before);assert.equal(JSON.stringify(state),before);
 r.manualState.plan.team='copie';assert.equal(state.plan.team,'Consigne terrain');
 assert.throws(()=>buildLot11Snapshot(source(),contract(),refs(),{metadata:meta,manualState:{...state,agencyCode:'01K'}}));
 const unknown=contract();unknown.clientExclusions={state:'unknown'};const s=buildLot11Snapshot(source(),unknown,refs(),{metadata:meta}).snapshot;
 assert.equal(s.unloadingQuality,undefined);assert.equal(s.anomalySummary,undefined);assert.deepEqual(snapshotContractErrors(s),[]);
});
test('Lot11: existing score/export consumers operate on approved synthetic candidates only',()=>{
 const c=approved(contract()),r=buildLot11Snapshot(source(),c,refs(),{metadata:meta});const s=r.snapshot;
 assert.deepEqual(snapshotContractErrors(s),[]);assert.equal(s.operationalScore.status,'available');
 assert.ok(matchExportAwards(s).length>0);
 const model=candidateExport(r,{agency:{code:'058',name:'Test'},league:{id:'argent',criteria:s.performanceCriteria},expectedMatchDate:s.match.date,expectedImportedAt:meta.importedAt});
 assert.equal(model.criteria.zonageMinutes,30);assert.equal(model.hourlyPerformance.length,s.hourlyPerformance.length);
 assert.equal(model.yellowCards.length,0);
});

test('Lot11: every 2–6 KPI subset, PDF absence, custom targets and manual context use existing rules',async()=>{
 const {SCORE_KPI_CATALOG,evaluateScoreRules}=await import('../../server/score-rules.mjs');
 const c=approved(contract()),ids=SCORE_KPI_CATALOG.map(x=>x.id);
 const pdf={sourceName:'synthetic-106J.pdf',importedAt:null,referenceDate:'2026-11-09',agencyCode:'058',punctuality:{arrivalPunctuality:83,departurePunctuality:84,destinationPunctuality:85,temperatureReturn:86},expedition:{tonnage:42}};
 const base=buildLot11Snapshot(source(),c,refs(),{metadata:meta,dailyIndicators:pdf});
 let combinations=0;
 for(let mask=1;mask<(1<<ids.length);mask++){
  const chosen=ids.filter((_,i)=>mask&(1<<i));if(chosen.length<2||chosen.length>6)continue;
  for(const target of [45,50,60,70,57]){
   const rules={version:1,indicators:chosen.map((id,i)=>({id,targetPercent:i===0?target:null,goalsFor:i%3+1,goalsAgainst:1}))};
   const r=evaluateScoreRules(base.snapshot,rules,target);assert.equal(r.status,'available');assert.equal(r.indicators.length,chosen.length);
   const missing=structuredClone(base.snapshot);missing.dailyIndicators=null;
   assert.equal(evaluateScoreRules(missing,rules,target).status,chosen.some(id=>SCORE_KPI_CATALOG.find(x=>x.id===id).source==='106J')?'unavailable':'available');
   combinations++;
  }
 }
 assert.equal(combinations,1190);
 const {renderMatchPdf}=await import('../../server/match-export-pdf.mjs');
 const model=candidateExport(base,{agency:{code:'058',name:'Synthetic only'},league:{id:'argent',criteria:base.snapshot.performanceCriteria},expectedMatchDate:base.snapshot.match.date,expectedImportedAt:meta.importedAt});
 const bytes=renderMatchPdf(model);assert.ok(Buffer.from(bytes).subarray(0,4).toString()==='%PDF');
 const {ceremonyPolyvalents}=await import('../../src/ceremony-selection.ts');
 const winners=matchExportAwards(base.snapshot).filter(a=>a.kind!=='polyvalent').map(a=>a.name);
 assert.ok(ceremonyPolyvalents(base.snapshot.players,winners).every(p=>!winners.includes(p.name)));
});

test('Lot11: explicit precision recommendation propagates through rows, charts, positions and Coach',()=>{
 const b=workbook([line('13:00:00','DECHG','P'),line('13:30:01','ZONAGE','P')]),c=contract();
 const minute=buildLot11Snapshot(b,c,refs(),{metadata:meta});assert.equal(minute.snapshot.candidate.observedIndicators.passRate,100);
 c.recommendations={passes:'seconds-inclusive-second'};
 const second=buildLot11Snapshot(b,c,refs(),{metadata:meta});assert.equal(second.snapshot.candidate.observedIndicators.passRate,0);
 assert.equal(second.engine.raw.passes.rows.every(r=>!r.won),true);
 assert.equal(second.snapshot.hourlyPerformance.every(p=>p.rate===0),true);
 assert.equal(second.snapshot.positions[0].duelWon,false);
 assert.equal(second.snapshot.coach.travelRisks[0].delayedPositions,2);
});

test('Lot11: reception and loading exclusions do not contaminate the other indicator scopes',()=>{
 const c=contract(),build=exclusions=>buildLot11Snapshot(source(),c,refs(),{metadata:meta,exclusions});
 const base=build({}),loading=build({loadingExcludedTravelCodes:['L']}),reception=build({receptionExcludedTravelCodes:['A']});
 assert.deepEqual(loading.engine.raw.passes,base.engine.raw.passes);
 assert.deepEqual(reception.engine.raw.passes,base.engine.raw.passes);
 assert.equal(loading.snapshot.unloadingQuality.eligibleTrips,base.snapshot.unloadingQuality.eligibleTrips);
 assert.equal(loading.snapshot.loadingQuality.loadingDetails.length,0);
 assert.deepEqual(reception.snapshot.loadingQuality,base.snapshot.loadingQuality);
 assert.equal(reception.snapshot.unloadingQuality.eligibleTrips,0);
 assert.equal(reception.snapshot.unloadingHourlyAnalysis.items.length,0);
 assert.equal(reception.snapshot.unloadingQuality.targetedPercent,null);
 assert.equal(base.snapshot.candidate.metadata.referenceRevision,1);
});
