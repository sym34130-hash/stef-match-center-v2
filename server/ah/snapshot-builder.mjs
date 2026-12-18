import {measurePhase} from './performance.mjs';
import {boundedMemo} from './performance.mjs';
import { candidatePlayers, candidateCompositionPeriods } from './players.mjs';
import { buildLot10Engine } from './operational-engine.mjs';
import { buildLot9Analysis } from './business-contract.mjs';
import { validateReferenceData, lookupFact } from './reference-data.mjs';
import { buildOperationalAnalyses } from '../operational-analysis.mjs';
import { evaluateScoreRules } from '../score-rules.mjs';
const minutes = s => Number(s.slice(0,2))*60+Number(s.slice(3));
const paris = new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
// Parser already rejects ambiguous/nonexistent wall times. No host timezone.
const cachedinstant = boundedMemo(serial => {
  const wall = Math.round(Date.UTC(1899,11,30)+serial*86400000);
  const target = new Date(wall).toISOString().slice(0,19).replace('T',' ');
  const dates = [3600000,7200000].map(offset=>new Date(wall-offset)).filter(d=>paris.format(d)===target);
  if(dates.length!==1)throw new Error('Ambiguous/nonexistent source time');return dates[0];
});
function instant(serial) { return new Date(cachedinstant(serial)); }
function buildCandidateSnapshotInternal(buffer, contract, references, { policy = {}, exclusions = {}, dailyIndicators = null, scoreRules, leagueTarget = 50, historicalContinuity = false } = {}) {
  validateReferenceData(references, contract.config.agencyCode);
  const engine = buildLot10Engine(buffer, contract.config, { ...contract.targets, ...exclusions, qualifiedPopulationOnly: historicalContinuity }, policy);
  // The local continuity path reuses its calculated base instead of parsing
  // and calculating the same workbook a second time for research-only gates.
  const gate = historicalContinuity ? {
    sourceBlock: engine.raw.base.invalid.length ? 'invalid-source' : null,
    metrics: Object.fromEntries(Object.entries({passRate:engine.raw.passes.percent,loadingPercent:engine.raw.base.loading.percent,
      unloadingPercent:engine.raw.reception.percent,possessionPercent:engine.possessionStrategies.historical.percent}).map(([key,value])=>[key,{value}])),
    reception:{won:engine.raw.reception.won,total:engine.raw.reception.eligible,travels:engine.raw.reception.travels},
  } : buildLot9Analysis(buffer, contract, { ...exclusions, globalExcludedTravelCodes: engine.exclusions.all });
  const raw = engine.raw, date = contract.config.referenceDate;
  const operationalDate = serial => new Date(Date.UTC(1899,11,30) + Math.floor(serial - minutes(contract.config.operationalDayStart)/1440)*86400000).toISOString().slice(0,10);
  const rows = engine.rows.map(r => ({ ...r, startedAt: instant(r.serial), post: lookupFact(references,'assignments',operationalDate(r.serial),r.operator)?.role ?? 'Joueur' }));
  const players = candidatePlayers(rows);
  const category = type => [...players].filter(p=>p.byType[type]>0).sort((a,b)=>b.positionsByType[type]-a.positionsByType[type]||b.byType[type]-a.byType[type]||b.operations-a.operations||a.name.localeCompare(b.name,'fr'));
  const travel = t => ({...t,destination:lookupFact(references,'destinations',new Date(Date.UTC(1899,11,30)+t.operationalDate*86400000).toISOString().slice(0,10),t.travelCode)?.destination??null});
  const start=contract.config.analysisWindow.start, endMinutes=(minutes(contract.config.analysisWindow.endExclusive)+1439)%1440;
  const end=`${String(Math.floor(endMinutes/60)).padStart(2,'0')}:${String(endMinutes%60).padStart(2,'0')}`;
  const period={start,end,startMinutes:minutes(start),endMinutes,isOvernight:minutes(start)>endMinutes};
  const loadingQuality={sourceAvailable:!gate.sourceBlock,targeted:raw.base.loading.targeted,offTarget:raw.base.loading.offTarget,
    targetedPercent:gate.sourceBlock?null:raw.base.loading.percent,travels:raw.base.loading.travels.map(travel)};
  const analysis=buildOperationalAnalyses({rows,period,criteria:{zonageMinutes:contract.targets.zonageMinutes,unloadingSeconds:contract.targets.unloadingTargetSeconds},
    loadingQuality,minimumReceptionPositions:15,receptionExcludedCodes:new Set(exclusions.receptionExcludedTravelCodes??[])});
  if(analysis.anomalySummary?.loading)analysis.anomalySummary.loading.source='A:H candidate';
  // Reception KPI and its descriptive series must not claim verified scope
  // when client exclusions are unknown or a configured dated scope is not
  // yet supported by the reused hourly-analysis function.
  const receptionSeriesBlock = gate.metrics.unloadingPercent.value === null
    ? gate.metrics.unloadingPercent.status
    : contract.clientExclusions.state === 'configured' ? 'dated-client-series-not-yet-reconciled' : null;
  if(receptionSeriesBlock){
    analysis.unloadingHourlyAnalysis={...analysis.unloadingHourlyAnalysis,state:'indisponible',reason:receptionSeriesBlock};
    analysis.anomalySummary.unloading={offTargetTravels:null,eligibleTravels:null};
  }
  const indicators={passRate:gate.metrics.passRate.value===null?null:raw.passes.percent,
    loadingPercent:loadingQuality.targetedPercent,
    unloadingPercent:gate.metrics.unloadingPercent.value===null?null:gate.metrics.unloadingPercent.value,
    possessionPercent:gate.metrics.possessionPercent.value===null?null:raw.possession.percent};
  const average = rows.length / Math.max(players.length,1);
  const rowById = new Map(rows.map(r=>[r.sourceRow,r]));
  const risks = [...Map.groupBy(raw.passes.rows.filter(r=>!r.won),r=>rowById.get(r.sourceRow)?.travelCode||'Non renseigné')]
    .map(([travelCode,items])=>({travelCode,delayedPositions:items.length})).sort((a,b)=>b.delayedPositions-a.delayedPositions).slice(0,8);
  const card = (p,label,detail,type) => p ? {label,detail,name:p.name,role:p.role,operations:p.operations,value:p.byType[type],valueLabel:`opérations ${type}`,score:p.score} : null;
  const snapshot={version:1,sourceName:'Données!A:H',agency:{code:contract.config.agencyCode},match:{date,periodStart:start,periodEnd:end,timeRangeLabel:`${start} - ${end}`},
    performanceCriteria:{zonageMinutes:contract.targets.zonageMinutes,loadingSeconds:contract.targets.loadingTargetSeconds,unloadingSeconds:contract.targets.unloadingTargetSeconds,scoreTargetPercent:leagueTarget},
    summary:{sourceRows:raw.base.sourceRows,operations:rows.length,positions:new Set(rows.map(r=>r.position)).size,players:players.length,passRate:indicators.passRate,possessionPercent:indicators.possessionPercent},
    highlights:{manOfTheMatch:null,bestScorer:card(category('CHG')[0],'Joueur Attaque','Meilleur(e) buteur(se)','CHG'),bestPasser:card(category('ZONAGE')[0],'Joueur Milieu','Meilleur(e) passeur(se)','ZONAGE'),defensiveWall:card(category('DECHG')[0],'Joueur Défense','Meilleur(e) joueur(se)','DECHG')},players,compositionPeriods:candidateCompositionPeriods(rows,start,end),categoryRankings:{attack:category('CHG'),midfield:category('ZONAGE'),defense:category('DECHG')},loadingQuality,
    unloadingQuality:{targeted:gate.reception.won,eligibleTrips:gate.reception.total,targetedPercent:indicators.unloadingPercent,travels:gate.reception.travels.map(travel)},
    hourlyPerformance:raw.passes.hourlyDechg,positions:raw.possession.details,...analysis,
    yellowCards:{status:references.attributedCards.length?'externally-attributed':'unavailable',items:references.attributedCards.filter(f=>f.date===date)},temperatureObservations:engine.temperatureObservations,
    dailyIndicators,operationalScore:{status:'unavailable',indicators},
    coach:{playersInForm:players.slice(0,5),polyvalents:players.filter(p=>p.operationTypes>=2).sort((a,b)=>b.polyvalence-a.polyvalence||b.operations-a.operations).slice(0,6),specialists:players.filter(p=>p.dominantShare>=90&&p.operations>=Math.max(10,average*0.4)).sort((a,b)=>b.dominantShare-a.dominantShare).slice(0,6),progressPlayers:players.filter(p=>p.operations<average*0.65).sort((a,b)=>a.operations-b.operations).slice(0,5),travelRisks:risks,alerts:null},
    provenance:{mode:'experimental-only',configurationId:contract.config.configurationId,revision:contract.revision,referenceRevision:references.revision,availability:gate.metrics},
    compatibility:{kind:'candidate-data-contract',notDropInHistoricalSnapshot:true,missing:['full historical alerts/causerie policy and factual manual state','full-period assignments when external facts absent','consumer adaptation for null statuses']}};
  if(scoreRules)snapshot.operationalScore={...evaluateScoreRules(snapshot,scoreRules,leagueTarget),indicators};
  return {snapshot,engine,availability:gate.metrics};
}

export function buildCandidateSnapshot(...args) {return measurePhase('snapshot-base',()=>buildCandidateSnapshotInternal(...args));}
