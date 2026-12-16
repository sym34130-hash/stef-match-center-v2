import test from'node:test';import assert from'node:assert/strict';
import{buildConfiguredAh}from'../../server/ah/source-engine.mjs';import{buildCandidatesFromConfiguredBase}from'../../server/ah/metrics.mjs';
import{workbook,line,contract}from'../fixtures/contract-workbook.mjs';
const config={...contract().config,operatorMinimumOperations:70,operatorMinimumDurationSeconds:10800,operatorReferenceWindow:{kind:'clock',start:'22:00',endExclusive:'06:00'},analysisWindow:{kind:'clock',start:'19:00',endExclusive:'22:31'}};
const targets={loadingTargetSeconds:165,unloadingTargetSeconds:60,zonageMinutes:30};
function fixture(){const known=[line('22:00:00','DECHG','P'),line('22:10:00','ZONAGE','P'),...Array.from({length:70},(_,i)=>line(`${String(22+Math.floor(i*4/60)%2).padStart(2,'0')}:${String(i*4%60).padStart(2,'0')}:00`,'CHG','R'+i)),line('02:00:00','CHG','END','A','2026-11-11')];const missing=line('21:00:00','DECHG','M');missing[0]='ABSENT';const insufficient=line('22:15:00','DECHG','U');insufficient[0]='SHORT';return workbook([...known,missing,insufficient]);}
test('Lot14B: missing references and below-threshold operators do not contaminate the qualified population',()=>{
 const base=buildConfiguredAh(fixture(),config,targets),raw=buildCandidatesFromConfiguredBase(base,config,{...targets,qualifiedPopulationOnly:true});
 assert.ok(base.qualified.some(r=>r.reason==='operator-reference-missing'));assert.ok(base.qualified.some(r=>r.reason==='operator-threshold'));
 assert.equal(raw.passes.status,'candidate');assert.equal(raw.passes.total,2);assert.equal(raw.passes.won,2);assert.equal(raw.passes.percent,100);
 assert.equal(raw.passes.rows.some(r=>base.qualified.find(x=>x.sourceRow===r.sourceRow).operator!=='OP'),false);
 assert.equal(buildCandidatesFromConfiguredBase(base,config,targets).passes.status,'blocked-invalid-or-unqualified-source');
});
test('Lot14B: no qualified population remains unavailable; malformed source still blocks',()=>{
 const base=buildConfiguredAh(workbook([line('21:00:00','DECHG','M')]),config,targets);
 const result=buildCandidatesFromConfiguredBase(base,config,{...targets,qualifiedPopulationOnly:true});assert.equal(result.passes.percent,null);assert.equal(result.passes.total,0);
 const invalid=structuredClone(base);invalid.invalid=[{sourceRow:2,reason:'critical-field'}];assert.equal(buildCandidatesFromConfiguredBase(invalid,config,{...targets,qualifiedPopulationOnly:true}).passes.status,'blocked-invalid-or-unqualified-source');
});
