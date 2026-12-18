// Reuse the site's selected-period and reception cohort contracts, including
// the existing choice of one dated operating period in multi-day imports.
import {selectNight,buildOperationalAnalyses}from '../operational-analysis.mjs';
import {buildReceptionCohort}from '../reception-cohort.mjs';
import {prepareReceptionScope}from '../reception-exclusions.mjs';
import {candidateInstant}from './snapshot-contract.mjs';
const pct=(n,d)=>d?Math.round(n/d*1000)/10:null;
const duration=s=>{const n=Math.round(s);return `${String(Math.floor(n/60)).padStart(2,'0')}:${String(n%60).padStart(2,'0')}`;};
const clockFormatter=new Intl.DateTimeFormat('fr-FR',{timeZone:'Europe/Paris',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
const clock=date=>clockFormatter.format(new Date(date));
export function applyHistoricalReception(snapshot,rows,period,criteria,exclusions){
 const dated=rows.map(r=>({...r,startedAt:candidateInstant(r.serial)})),selected=selectNight(dated,period);
 const scope=prepareReceptionScope(selected.selectedRows,exclusions,{clientColumnPresent:false});
 const cohort=buildReceptionCohort(scope.rows,criteria.unloadingSeconds),trips=cohort.travels,won=trips.filter(t=>!t.offTarget).length,lost=trips.length-won;
 const analysis=buildOperationalAnalyses({rows:dated,period,criteria,loadingQuality:{...snapshot.loadingQuality,sourceAvailable:true},receptionExcludedCodes:scope.excludedTravelCodes,precomputedZonage:snapshot.zonageDiagnostic});
 snapshot.unloadingHourlyAnalysis=analysis.unloadingHourlyAnalysis;snapshot.anomalySummary=analysis.anomalySummary;snapshot.anomalySummary.loading.source='A:H';
 const agency=code=>{const groups=[...Map.groupBy(scope.rows.filter(r=>r.travelCode===code&&r.operationType==='DECHG'&&r.agencySegment),r=>r.agencySegment)];groups.sort((a,b)=>b[1].length-a[1].length||Math.min(...a[1].map(r=>r.serial))-Math.min(...b[1].map(r=>r.serial)));return groups[0]?.[0]??'Non renseignée';};
 const duels=trips.map(t=>({travelCode:t.travelCode,destination:null,agency:agency(t.travelCode),time:clock(t.start),positions:t.operationRows,timePerPosition:duration(t.timePerPositionSeconds),result:t.offTarget?'perdu':'gagné'}));
 snapshot.unloadingDuelQuality={won,lost,wonPercent:pct(won,trips.length),lostPercent:pct(lost,trips.length),duels,lostDuels:duels.filter(d=>d.result==='perdu')};
 snapshot.unloadingQuality={targeted:won,offTarget:lost,targetedPercent:pct(won,trips.length),offTargetPercent:pct(lost,trips.length),eligibleTrips:trips.length,targetTimePerPosition:duration(criteria.unloadingSeconds),averageTimePerPositionSeconds:trips.length?Math.round(trips.reduce((n,t)=>n+t.timePerPositionSeconds,0)/trips.length):null,travels:trips.map(t=>({travelCode:t.travelCode,destination:null}))};
 snapshot.receptionScope=scope.scope;
 snapshot.operationalScore.indicators.unloadingPercent=snapshot.unloadingQuality.targetedPercent;
 snapshot.candidate.observedIndicators.unloadingPercent=snapshot.unloadingQuality.targetedPercent;
 snapshot.candidate.availability.unloadingPercent={status:'candidate-local',value:snapshot.unloadingQuality.targetedPercent};
}
