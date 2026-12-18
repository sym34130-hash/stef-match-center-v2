import {boundedMemo} from './performance.mjs';
// No storage and no historical snapshot input. This object stays local.
import { buildCandidateSnapshot } from './snapshot-builder.mjs';
import { validateLot9Contract } from './business-contract.mjs';
import { datedReception } from './dated-reception.mjs';
import { qualificationTrace, applyPassRecommendation } from './numerics.mjs';
import { matchExportModel } from '../match-export-model.mjs';
import { evaluateScoreRules } from '../score-rules.mjs';
const pct=(n,d)=>d?Math.round(n/d*1000)/10:null;
const clock=s=>Math.floor(Math.round(s%1*86400)/60);
const parse=t=>Number(t.slice(0,2))*60+Number(t.slice(3));
const day=(serial,config)=>Math.floor(serial-parse(config.operationalDayStart)/1440);
const isoDay=d=>new Date(Date.UTC(1899,11,30)+d*86400000).toISOString().slice(0,10);
const roles={CHG:'Attaquant',ZONAGE:'Milieu',DECHG:'Défenseur'};
const status=(a,b)=>a===null?'À COMPLÉTER':a>b?'MAÎTRISÉ':a===b?'À SURVEILLER':'ACTION NÉCESSAIRE';
const duration=s=>{const whole=Math.round(s);return `${String(Math.floor(whole/60)).padStart(2,'0')}:${String(whole%60).padStart(2,'0')}`;};
const localClock=serial=>{const s=Math.round(serial%1*86400);return `${String(Math.floor(s/3600)%24).padStart(2,'0')}:${String(Math.floor(s/60)%60).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`;};
const formatter=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
const cachedcandidateInstant = boundedMemo(serial => {
 const wall=Math.round(Date.UTC(1899,11,30)+serial*86400000),text=new Date(wall).toISOString().slice(0,19).replace('T',' ');
 const found=[3600000,7200000].map(offset=>new Date(wall-offset)).filter(d=>formatter.format(d)===text);
 if(found.length!==1)throw new Error('Ambiguous/nonexistent Paris source timestamp');return found[0];
});
export function candidateInstant(serial) { return new Date(cachedcandidateInstant(serial)); }
function manualCopy(state,config){
 if(state===null)return null;
 if(state.agencyCode!==config.agencyCode||state.matchDate!==config.referenceDate||!Number.isInteger(state.revision)||state.revision<1)
  throw new Error('Manual state agency/date/revision mismatch');
 return structuredClone(state);
}
function decoratePlayers(players){return players.map(p=>{
 const dominant=Object.entries(p.byType).sort((a,b)=>b[1]-a[1])[0]?.[0];
 return {...p,role:p.assignmentAvailable?p.role:roles[dominant]??'Joueur',
  roleSource:p.assignmentAvailable?'dated-assignment':'observed-activity',actualAssignment:p.assignmentAvailable?p.role:null};
});}
export function buildLot11Snapshot(buffer,contract,references,{metadata,manualState=null,dailyIndicators=null,policy={},exclusions={},leagueTarget=50,scoreRules,historicalContinuity=false}={}){
 validateLot9Contract(contract);
 if(!metadata?.sourceName?.trim()||!/^\d{4}-\d{2}-\d{2}T/.test(metadata.importedAt??'')||!Number.isFinite(Date.parse(metadata.importedAt)))
  throw new Error('Explicit source/import metadata required');
 const c=contract.config,t=contract.targets;
 if(references.attributedCards.some(f=>f.time!==undefined&&!/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(f.time)))throw new Error('Invalid attributed-card time');
 const base=buildCandidateSnapshot(buffer,contract,references,{policy,exclusions,dailyIndicators,leagueTarget,historicalContinuity});
 const s=base.snapshot,raw=base.engine.raw,rows=base.engine.rows;
 raw.passes=applyPassRecommendation(raw,c,t.zonageMinutes,contract.recommendations?.passes??'seconds-inclusive-minute');
 if(raw.base.qualified.some(r=>!r.position)||raw.base.invalid.length||base.availability.loadingPercent.status==='blocked-source'||base.availability.loadingPercent.status==='blocked-effective-period')
  throw new Error('Invalid/out-of-effect source cannot become a consumable Snapshot');
 const manual=manualCopy(manualState,c);
 // Lot12: no named client column in A:H means optional filtering is not applicable,
 // not an attestation that clients do not exist. Preserve the Lot11 research mode.
 const clientPolicy=historicalContinuity&&contract.clientExclusions.state==='unknown'?{state:'not-applicable'}:contract.clientExclusions;
 const rec=datedReception(raw,{...c,unloadingTargetSeconds:t.unloadingTargetSeconds},clientPolicy,candidateInstant);
 const disposition=contract.recommendations?.possession??'historical-statistic';
 if(!['historical-statistic','operational-day-guarded'].includes(disposition))throw new Error('Unknown possession recommendation');
 const proposals=contract.decisions??{};
 const approved=key=>proposals[key]?.status==='approved-local'&&proposals[key].configurationId===c.configurationId
  &&proposals[key].revision===contract.revision&&proposals[key].agencyCode===c.agencyCode
  &&Boolean(proposals[key].actor?.trim()&&proposals[key].evidence?.trim());
 const allApproved=approved('passNumerics')&&approved('operatorQualification')&&approved('dzScope')&&approved('possession');
 const possessionCounts=disposition==='historical-statistic'?base.engine.possessionStrategies.historical:raw.possession;
 const observed={passRate:raw.passes.percent,loadingPercent:raw.base.loading.percent,
  unloadingPercent:rec.percent,possessionPercent:disposition==='historical-statistic'?base.engine.possessionStrategies.historical.percent:raw.possession.percent};
 const usable={...observed,passRate:historicalContinuity||approved('passNumerics')&&approved('operatorQualification')&&approved('dzScope')&&base.availability.passRate.value!==null?observed.passRate:null,
  possessionPercent:historicalContinuity||approved('possession')?observed.possessionPercent:null};
 const warnings=[...raw.base.warnings];
 if(!allApproved&&!historicalContinuity)warnings.push('Règles candidates en attente d’approbation locale ; aucune certification métier implicite.');
 if(!rec.available)warnings.push('Périmètre client de réception non vérifié ou faits incomplets.');
 if(raw.possession.ambiguous||base.engine.possessionStrategies.historical.details.some(p=>p.ambiguous))warnings.push('La statistique de possession ne prouve pas l’identité physique des unités.');
 const lost=raw.passes.rows.filter(r=>!r.won),scoreByPosition=Map.groupBy(raw.passes.rows,r=>r.position);
 s.players=decoratePlayers(s.players);
 for(const half of ['first','second'])s.compositionPeriods[half].players=decoratePlayers(s.compositionPeriods[half].players);
 for(const quarter of s.compositionPeriods.quarters)quarter.players=decoratePlayers(quarter.players);
 const byName=new Map(s.players.map(p=>[p.name,p]));
 for(const k of ['playersInForm','polyvalents','specialists','progressPlayers'])s.coach[k]=s.coach[k].map(p=>byName.get(p.name));
 for(const h of Object.values(s.highlights))if(h)h.role=byName.get(h.name)?.role??h.role;
 s.importedAt=metadata.importedAt;s.sourceName=metadata.sourceName;
 s.agency={code:c.agencyCode,detectedCode:'',name:metadata.agencyName??c.agencyCode};
 const serials=rows.map(r=>r.serial),first=serials.length?candidateInstant(Math.min(...serials)).toISOString():null,last=serials.length?candidateInstant(Math.max(...serials)).toISOString():null;
 const rates=Object.values(usable),complete=rates.every(Number.isFinite);
 const goals=complete?rates.filter(v=>v>leagueTarget).length:null,conceded=complete?rates.length-goals:null;
 s.operationalScore={status:complete?'available':'unavailable',targetPercent:leagueTarget,goalsFor:goals,goalsAgainst:conceded,indicators:usable,
  loading:{status:observed.loadingPercent===null?'unavailable':'available',scored:observed.loadingPercent===null?null:observed.loadingPercent>leagueTarget?1:0,
   conceded:observed.loadingPercent===null?null:observed.loadingPercent>leagueTarget?0:1,targetSeconds:t.loadingTargetSeconds}};
 s.match={...s.match,firstOperation:first,lastOperation:last,score:usable.passRate===null?null:Math.round(usable.passRate),status:status(goals,conceded),
  objective:`Maintenir le zonage dans le délai cible de ${t.zonageMinutes} minutes.`,dzTargetMinutes:t.zonageMinutes,periodLabel:s.match.timeRangeLabel,
  filterDescription:'A:H : qualification opérateur, plage et exclusions versionnées.',scoringFilterDescription:'Population de score A:H distincte de la cohorte réception.'};
 const roleDistribution=['Attaquant','Milieu','Défenseur','Polyvalent'].map(role=>({role,count:s.players.filter(p=>p.role===role).length,percent:pct(s.players.filter(p=>p.role===role).length,s.players.length)??0}));
 s.summary={...s.summary,travels:new Set(rows.map(r=>r.travelCode).filter(Boolean)).size,duelWon:raw.passes.won,duelTotal:raw.passes.total,duelRate:usable.passRate,
  passRate:usable.passRate,possessionPercent:usable.possessionPercent,possessionPositions:{zonage:new Set(rows.filter(r=>r.operationType==='ZONAGE').map(r=>r.position)).size,
   reception:possessionCounts.received,matched:usable.possessionPercent===null?null:possessionCounts.zoned},
  operationCounts:Object.fromEntries(['CHG','DECHG','ZONAGE'].map(type=>[type,rows.filter(r=>r.operationType===type).length])),roleDistribution,scoringRows:raw.passes.total};
 const rowById=new Map(rows.map(r=>[r.sourceRow,r]));
 s.positions=[...Map.groupBy(rows,r=>r.position)].map(([id,ops])=>{
  const reception=ops.filter(r=>r.operationType==='DECHG').sort((a,b)=>a.serial-b.serial)[0]??ops.reduce((a,b)=>a.serial<b.serial?a:b);
  const z=ops.filter(r=>r.operationType==='ZONAGE'&&r.serial>=reception.serial).sort((a,b)=>a.serial-b.serial)[0];
  const scored=scoreByPosition.get(id)??[],delaySeconds=z?Math.max(0,Math.round((z.serial-reception.serial)*86400)):null;
  const won=scored.length?scored.some(r=>r.won):delaySeconds!==null&&delaySeconds<=t.zonageMinutes*60;
  return {id,travelCode:ops.find(r=>r.travelCode)?.travelCode??'',agencySegment:ops[0].agencySegment,operators:[...new Set(ops.map(r=>r.operator))],
   firstOperation:candidateInstant(Math.min(...ops.map(r=>r.serial))).toISOString(),lastOperation:candidateInstant(Math.max(...ops.map(r=>r.serial))).toISOString(),
   delayMinutes:z?Math.round(Math.max(0,Math.round((z.serial-reception.serial)*86400))/60):null,duelWon:won,status:won?'MAÎTRISÉ':'À SURVEILLER'};
 });
 s.coach.travelRisks=[...Map.groupBy(lost,r=>rowById.get(r.sourceRow)?.travelCode||'Non renseigné')].map(([travelCode,items])=>({travelCode,delayedPositions:items.length})).sort((a,b)=>b.delayedPositions-a.delayedPositions).slice(0,8);
 s.coach.alerts=[];
 if(lost.length)s.coach.alerts.push({level:lost.length/Math.max(raw.passes.total,1)>0.3?'ACTION NÉCESSAIRE':'À SURVEILLER',title:'Positions à sécuriser',detail:`${lost.length} ligne(s) hors délai dans la population candidate de score.`});
 if(warnings.length)s.coach.alerts.push({level:'À SURVEILLER',title:'Contrôle import',detail:warnings[0]});
 if(!s.coach.alerts.length)s.coach.alerts.push({level:'MAÎTRISÉ',title:'Match lisible',detail:'Aucun blocage détecté dans le périmètre local validé.'});
 const weak=roleDistribution.reduce((a,b)=>b.count<a.count?b:a,roleDistribution[0]);
 s.causerie=[{label:'Priorité',value:!complete?'Compléter les indicateurs avant de conclure le match.':goals>conceded?'Maintenir le rythme et sécuriser les fins de séquence.':'Reprendre les indicateurs sous l’objectif de la ligue.'},
  {label:'Risque principal',value:lost.length?`${lost.length} position(s) à sécuriser dans le plan de jeu.`:'Risque principal maîtrisé sur le dernier import.'},
  {label:'Objectif',value:s.match.objective},{label:'Arbitrage',value:weak?`Surveiller l’équilibre ${weak.role.toLowerCase()}.`:'Aucun arbitrage critique.'},
  {label:'Heure de revue',value:warnings.length?'Après correction de l’import.':'À la mi-temps opérationnelle.'}];
 const loadingTravels=raw.base.loading.travels.filter(v=>v.eligible&&!v.excludedFromLoading);
 const shot=v=>({travelCode:v.travelCode,time:localClock(v.first),positions:String(v.positionRows),timePerPosition:duration(v.roundedSecondsPerPosition),where:'A:H',result:v.withinTarget?'cadré':'non cadré'});
 s.loadingQuality={targeted:loadingTravels.filter(v=>v.withinTarget).length,offTarget:loadingTravels.filter(v=>!v.withinTarget).length,targetedPercent:observed.loadingPercent,
  offTargetPercent:observed.loadingPercent===null?null:Math.round((100-observed.loadingPercent)*10)/10,targetTimePerPosition:duration(t.loadingTargetSeconds),
  averageTimePerPositionSeconds:loadingTravels.length?Math.round(loadingTravels.reduce((n,v)=>n+v.roundedSecondsPerPosition,0)/loadingTravels.length):null,
  loadingDetails:loadingTravels.map(shot),nonTargetedShots:loadingTravels.filter(v=>!v.withinTarget).map(shot)};
 if(rec.available){
  const destination=v=>references.destinations.find(f=>f.date===isoDay(v.operationalDate)&&f.travelCode===v.travelCode)?.destination??null;
  const agency=v=>{const items=v.sourceRows.map(id=>rowById.get(id)).filter(Boolean).filter(r=>r.agencySegment).sort((a,b)=>a.serial-b.serial);
   const groups=[...Map.groupBy(items,r=>r.agencySegment)];return groups.sort((a,b)=>b[1].length-a[1].length||a[1][0].serial-b[1][0].serial)[0]?.[0]??'Non renseignée';};
  const duel=v=>({travelCode:v.travelCode,destination:destination(v),agency:agency(v),time:localClock(v.first),positions:v.positionRows,timePerPosition:duration(v.secondsPerPosition),result:v.offTarget?'perdu':'gagné'});
  s.unloadingQuality={targeted:rec.won,offTarget:rec.lost,targetedPercent:rec.percent,offTargetPercent:rec.percent===null?null:Math.round((100-rec.percent)*10)/10,eligibleTrips:rec.travels.length,
   averageTimePerPositionSeconds:rec.hourly.meanSecondsPerPosition,targetTimePerPosition:duration(t.unloadingTargetSeconds),travels:rec.travels.map(v=>({travelCode:v.travelCode,destination:destination(v)}))};
  s.unloadingDuelQuality={won:rec.won,lost:rec.lost,wonPercent:rec.percent,lostPercent:rec.percent===null?null:Math.round((100-rec.percent)*10)/10,duels:rec.travels.map(duel),lostDuels:rec.travels.filter(v=>v.offTarget).map(duel)};
  s.unloadingHourlyAnalysis={...rec.hourly,grouping:'heure_du_premier_DECHG_de_la_periode'};
 }else{delete s.unloadingQuality;delete s.unloadingDuelQuality;delete s.unloadingHourlyAnalysis;}
 s.anomalySummary.loading.source='A:H';
 if(rec.available)s.anomalySummary.unloading={offTargetTravels:rec.lost,eligibleTravels:rec.travels.length};
 else delete s.anomalySummary; // unavailable optional section, no invented zero counters
 const firstByCode=new Map();const dateSets=new Map();
 for(const r of raw.base.qualified)if(r.retained&&r.operationType==='DECHG'&&r.travelCode){
  const old=firstByCode.get(r.travelCode);if(!old||r.serial<old.serial)firstByCode.set(r.travelCode,r);
  const dates=dateSets.get(r.travelCode)??new Set();dates.add(day(r.serial,c));dateSets.set(r.travelCode,dates);
 }
 const inPeriod=r=>{const m=clock(r.serial),a=parse(c.analysisWindow.start),b=parse(c.analysisWindow.endExclusive);return a<b?m>=a&&m<b:m>=a||m<b;};
 const arrivals=[...firstByCode.values()].filter(inPeriod).sort((a,b)=>a.serial-b.serial||a.travelCode.localeCompare(b.travelCode));
 s.hourlyPerformance=raw.passes.hourlyDechg.map(p=>{
  const records=arrivals.filter(r=>Math.floor(clock(r.serial)/60)===p.hour),ambiguous=records.some(r=>dateSets.get(r.travelCode).size>1);
  return {...p,label:`${String(p.hour).padStart(2,'0')}h`,arrivingTravels:ambiguous?null:records.length,arrivingTravelCodes:ambiguous?[]:records.map(r=>r.travelCode)};
 });
 s.overallHourlyPerformance=raw.passes.hourly.map(p=>({...p,label:`${String(p.hour).padStart(2,'0')}h`}));
 const attributed=references.attributedCards.filter(f=>f.date===c.referenceDate);
 s.yellowCards=attributed.map(f=>({playerName:f.operator,time:f.time??'',reason:f.reason,travelCode:f.travelCode}));
 s.yellowCardAudit={source:'Faits d’attribution datés administrés',sourceAvailable:references.cardsState==='confirmed',
  byReason:{temperature:attributed.filter(f=>f.category==='temperature').length,loading:attributed.filter(f=>f.category==='loading').length,other:attributed.filter(f=>!['temperature','loading'].includes(f.category)).length},
  matrix:{temperatureAvailable:false,loadingAvailable:false,temperatureCandidates:null,loadingCandidates:null,incompleteTemperature:null,incompleteLoading:null,unlistedCandidates:[]}};
 const unavailable=Object.entries(usable).filter(([,v])=>v===null).map(([id])=>({id,label:id,source:'Excel',reason:id==='unloadingPercent'?'Client scope incomplete':'Proposed or unverified rule'}));
 s.validation={rowCount:raw.base.sourceRows,criticalMissingRows:0,invalidDateRows:0,unknownOperationRows:0,duplicateRows:rows.length-new Set(rows.map(r=>JSON.stringify([r.operator,r.serial,r.operationType,r.position,r.travelCode,r.agencySegment,r.segmentType,r.temperature]))).size,
  issueRows:0,warnings,importReadiness:{status:unavailable.length?'partial':'complete',unavailableKpis:unavailable},filterStats:{sourceRows:raw.base.sourceRows,
   periodRows:rows.length,operatorRows:raw.base.qualified.filter(r=>r.retained).length,matchRows:rows.length,scoringRows:raw.passes.total,excludedByPeriod:raw.base.qualified.filter(r=>r.retained).length-rows.length,
   excludedByOperator:raw.base.qualified.filter(r=>['operator-threshold','operator-reference-missing','reception-not-first-minute'].includes(r.reason)).length,
   excludedByTravel:raw.base.qualified.filter(r=>r.reason==='travel-exclusion').length,excludedFromScore:rows.length-raw.passes.total}};
 s.excludedTravelCodes=base.engine.exclusions.all;
 s.loadingScope={excludedTravels:(exclusions.loadingExcludedTravelCodes??[]).map(code=>({code,reason:'Local configured loading exclusion',updatedAt:null})),availableTravels:[...new Set(raw.base.loading.travels.map(v=>v.travelCode))],effectiveExcluded:raw.base.loading.travels.filter(v=>v.excludedFromLoading).length};
 s.receptionScope={version:1,excludedTravels:(exclusions.receptionExcludedTravelCodes??[]).map(code=>({code,reason:'Local configured reception exclusion',updatedAt:null})),
  excludedClients:(contract.clientExclusions.excludedClients??[]).map(code=>({code,reason:'Local configured client exclusion',updatedAt:null})),availableTravels:[...new Set(raw.reception.travels.map(v=>v.travelCode))],
  availableClients:[...Map.groupBy(rec.audited.filter(v=>v.clientId),v=>v.clientId)].map(([code,items])=>({code,travels:items.length})),clientColumnPresent:contract.clientExclusions.state==='configured',
  excludedByTravelCount:(exclusions.receptionExcludedTravelCodes??[]).length,excludedByClientCount:rec.audited.filter(v=>v.excludedByClient).length,ambiguousClientTravels:rec.missing};
 s.candidate={contractVersion:1,mode:'local-only',certification:historicalContinuity?'historical-continuity-local':allApproved&&complete?'validated-local':allApproved?'incomplete-data':'pending-business-approval',approvalStatus:historicalContinuity?'not-required-for-local-continuity':allApproved?'approved-local':'pending-business-approval',observedIndicators:observed,
  metadata:{configurationId:c.configurationId,revision:contract.revision,referenceRevision:references.revision,effectiveFrom:contract.effectiveFrom,effectiveTo:contract.effectiveTo},availability:Object.fromEntries(Object.entries(usable).map(([id,value])=>[id,{status:value===null?id==='unloadingPercent'?'client-scope-unavailable':'pending-or-unverified-rule':'candidate-local',value}])),
  passStrategy:raw.passes.strategy,possessionReliability:{strategy:disposition,ambiguous:raw.possession.ambiguous,details:base.engine.possessionStrategies.historical.details},qualification:qualificationTrace(raw.base,c),
  manualStatePresent:manual!==null,exportEligible:(allApproved||historicalContinuity)&&complete,clientFiltering:clientPolicy.state==='not-applicable'?'source-column-absent':'configured-or-research'};
 delete s.compatibility;delete s.provenance;
 s.candidate.scopes={operatorReferenceWindow:c.operatorReferenceWindow,operatorAggregationScope:c.operatorAggregationScope,dzWindow:c.dzReferenceWindow,dzPivotScope:c.dzPivotScope??'retained-import',userWindow:c.analysisWindow,sourceRows:raw.base.sourceRows,retainedRows:raw.base.qualified.filter(r=>r.retained).length,scoreRows:raw.passes.total};
 s.candidate.provenance=Object.fromEntries(Object.keys(s).filter(k=>k!=='candidate').map(k=>[k,{source:['sourceName','importedAt','agency'].includes(k)?'explicit-import-metadata':k==='dailyIndicators'?'independent-106J':k==='yellowCards'?'dated-attribution-facts':'A:H+versioned-contract',status:s[k]===null||s[k]===undefined?'unavailable':'candidate-local'}]));
 if(!references.cardsState&&attributed.length===0)s.candidate.provenance.yellowCards.status='unavailable';
 s.candidate.fieldAvailability={'players.actualAssignment':s.players.every(p=>p.assignmentAvailable)?'available':'partial-or-unavailable',yellowCards:references.cardsState==='confirmed'?'confirmed-list':attributed.length?'partial-attributions':'unavailable',manualState:manual===null?'not-loaded':'preserved'};
 const preview=scoreRules?evaluateScoreRules(s,scoreRules,leagueTarget):null;
 return {snapshot:s,manualState:manual,scorePreview:preview,engine:base.engine,reception:rec};
}
export function candidateExport(result, options){
 if(!result.snapshot.candidate?.exportEligible)throw new Error('Candidate export blocked: unapproved or unavailable KPI');
 return matchExportModel({...options,snapshot:result.snapshot,causerie:result.manualState?.plan??null});
}
