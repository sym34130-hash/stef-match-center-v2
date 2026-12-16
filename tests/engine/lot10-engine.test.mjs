import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import * as XLSX from 'xlsx';
import {buildLot10Engine} from '../../server/ah/operational-engine.mjs';import {buildCandidateSnapshot} from '../../server/ah/snapshot-builder.mjs';import {validateReferenceData} from '../../server/ah/reference-data.mjs';
const config=()=>({...JSON.parse(fs.readFileSync(new URL('../../config/operational-profiles.json',import.meta.url))).qfc058,operatorMinimumOperations:1,operatorMinimumDurationSeconds:1,dzPivotScope:'retained-import'});
const targets={loadingTargetSeconds:165,unloadingTargetSeconds:60,zonageMinutes:30};
const line=(time,type,p,travel='A')=>['OP',(Date.parse(`2026-11-10T${time}Z`)-Date.UTC(1899,11,30))/86400000,type,p,travel,'058','EX',''];
const book=rows=>{const b=XLSX.utils.book_new();XLSX.utils.book_append_sheet(b,XLSX.utils.aoa_to_sheet([['Opérateur',"Date/Heure de début d'opération","Type d'opération",'N° Position','Code Voyage','Agence Segment','Type Segment','Température saisie'],...rows]),'Données');return XLSX.write(b,{type:'buffer',bookType:'xlsx'});};
const refs=()=>({version:1,agencyCode:'058',revision:1,actor:'test',evidence:'fixture',assignments:[],destinations:[],attributedCards:[]});
const contract=()=>({version:1,revision:1,actor:'test',evidence:'fixture',effectiveFrom:'2026-11-10',effectiveTo:'2026-11-10',config:config(),targets,dzValidation:{status:'unknown'},clientExclusions:{state:'unknown'}});
test('Lot10: sourced manual and minimum-travel exclusions affect population and DZ consistently',()=>{
 const b=book([line('13:00:00','DECHG','P'),line('13:10:00','ZONAGE','P'),line('13:20:00','CHG','Q','SHORT')]);
 const r=buildLot10Engine(b,config(),targets,{minimumTravelRows:2,evidence:'explicit fixture rule'});
 assert.deepEqual(r.exclusions.automatic,['SHORT']);assert.equal(r.rows.length,2);assert.equal(r.raw.passes.total,2);
 const excluded=buildLot10Engine(b,config(),targets,{manualExcludedTravelCodes:['A'],evidence:'explicit fixture rule'});
 assert.equal(excluded.raw.passes.total,0);assert.equal(excluded.raw.reception.eligible,0);
 assert.throws(()=>buildLot10Engine(b,config(),targets,{minimumTravelRows:8}));
});
test('Lot10: historical parity and physical-cycle reliability remain distinct',()=>{
 const b=book([line('13:00:00','DECHG','0'),line('13:10:00','ZONAGE','0')]);
 const r=buildLot10Engine(b,config(),targets);assert.equal(r.possessionStrategies.historical.percent,100);
 assert.equal(r.possessionStrategies.cycles.percent,null);
});
test('Lot10: reference bundle rejects cross-agency, duplicate facts and invented cards',()=>{
 const r=refs();assert.throws(()=>validateReferenceData(r,'01K'));
 r.destinations=[{date:'2026-11-10',travelCode:'A',destination:'Site connu',source:'registry'}, {date:'2026-11-10',travelCode:'A',destination:'Autre',source:'registry'}];assert.throws(()=>validateReferenceData(r,'058'));
 r.destinations=[];r.attributedCards=[{id:'one',date:'2026-11-10',travelCode:'A',reason:'',source:'event'}];assert.throws(()=>validateReferenceData(r,'058'));
});
test('Lot10: data adapter supplies details without copying unavailable values to zero',()=>{
 const b=book([line('13:00:00','DECHG','P'),line('13:10:00','ZONAGE','P')]);
 const r=buildCandidateSnapshot(b,contract(),refs()).snapshot;
 assert.equal(r.summary.passRate,null);assert.equal(r.summary.operations,2);assert.equal(r.players.length,1);
 assert.equal(r.players[0].role,'Joueur');assert.equal(r.yellowCards.status,'unavailable');
 assert.ok(r.zonageDiagnostic);assert.ok(r.unloadingHourlyAnalysis);assert.equal(r.positions.length,1);
 assert.equal(r.compatibility.notDropInHistoricalSnapshot,true);
});
test('Lot10: boundary overlap accounts for duplicate rows without changing bounds',()=>{
 const b=book([line('14:59:00','DECHG','P'),line('15:00:00','ZONAGE','P'),line('15:00:59','CHG','P')]);
 const c=config();c.analysisWindow={kind:'clock',start:'13:00',endExclusive:'15:01'};
 const a=buildLot10Engine(b,c,targets).raw.passes.rows;
 c.analysisWindow={kind:'clock',start:'15:00',endExclusive:'19:01'};
 const d=buildLot10Engine(b,c,targets).raw.passes.rows;
 const overlap=a.filter(r=>d.some(x=>x.sourceRow===r.sourceRow));assert.equal(overlap.length,2);
});

test('Lot10: Excel binary boundary differs from the inclusive 1800-second rule',()=>{
 const reception=13/24,zonage=13.5/24;
 assert.equal(30*60<=1800,true);
 assert.equal(zonage-reception<=30/1440,false);
});
