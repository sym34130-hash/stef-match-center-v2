// Native A:H application engine; preserves the certified calculation contracts.
import fs from 'node:fs';
import crypto from 'node:crypto';
import * as XLSX from 'xlsx';
import {operationalWorkbook} from './workbook-source.mjs';
import {measurePhase} from './performance.mjs';
import {buildLot11Snapshot} from './snapshot-contract.mjs';
import {calculatedCards}from './yellow-cards.mjs';
import {applyHistoricalReception}from './reception.mjs';
import {historicalArrivalAnnotations}from './arriving-travels.mjs';
import {evaluateScoreRules,defaultScoreRules}from '../score-rules.mjs';
import {normalizePerformanceCriteria,normalizeTimeRange,normalizeSnapshotContract,KPI_DICTIONARY_VERSION} from '../match-engine.mjs';
const profiles=JSON.parse(fs.readFileSync(new URL('../../config/operational-profiles.json',import.meta.url)));
const cache=new Map();
export const candidateCacheState=()=>({entries:cache.size,limit:8});
const norm=v=>String(v??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase();
const iso=d=>new Date(Date.UTC(1899,11,30)+d*86400000).toISOString().slice(0,10);
const minute=s=>Math.floor(Math.round(s%1*86400)/60);
const textMinute=t=>Number(t.slice(0,2))*60+Number(t.slice(3));
const datedPolicies = {
  "058": {
    "2026-11-06": {
      profileKey: "qfc058",
      exclusions: {
        manualExcludedTravelCodes: ["EMBA00", "AQJOU3"],
        minimumTravelRows: 8,
        evidence: "V4 exclusion policy transcribed in Lot10, effective reference 2026-11-06",
      },
    },
  },
};

function inPeriod(serial, period) {
  const clock = minute(serial);
  return period.isOvernight
    ? clock >= period.startMinutes || clock <= period.endMinutes
    : clock >= period.startMinutes && clock <= period.endMinutes;
}

function profilePeriod(profile, input = {}) {
  const endMinute = (textMinute(profile.analysisWindow.endExclusive) + 1439) % 1440;
  const end = `${String(Math.floor(endMinute / 60)).padStart(2, "0")}:${String(endMinute % 60).padStart(2, "0")}`;
  return normalizeTimeRange(input.start ?? profile.analysisWindow.start, input.end ?? end);
}

// Exact source identity, including Excel cell types (notably H errors vs numbers).
// Never collapse operations by operator, position, trip or rounded minute.
function rejectIdenticalOperations(rows, cells) {
  const seen = new Map();
  for (const [index, row] of rows.entries()) {
    if (!row[2] || !Number.isFinite(row[1])) continue;
    const identity = JSON.stringify(row.map((v, col) => {
      const cell = cells[index + 1]?.[col];
      return cell?.t === "e" ? ["error", cell.v] : v;
    }));
    const first = seen.get(identity);
    if (first) throw new Error("Doublon exact dans Données, lignes " + first + " et " + (index + 2)
      + ". Vérifie ces opérations dans le fichier source. Le dernier match est conservé.");
    seen.set(identity, index + 2);
  }
}

// Use the agency's reference shift, never a user-selected slice of the graph.
function checkServiceDates(serials, referencePeriod, operationalDay) {
  const days = new Map();
  for (const serial of serials) {
    const day = Math.floor(serial) - Number(referencePeriod.isOvernight && minute(serial) <= referencePeriod.endMinutes);
    days.set(day, (days.get(day) ?? 0) + 1);
  }
  if (days.size <= 1) return;
  if (!referencePeriod.isOvernight && serials.every(t => operationalDay(t) === operationalDay(serials[0]))) {
    return "Les opérations traversent minuit dans une même journée opérationnelle. Vérifie la plage du service.";
  }
  // A full night can carry a single earlier trace on its starting calendar date.
  // Keep the operation and flag it. Two separate service populations are rejected.
  const [previous, current] = [...days.keys()].sort((a,b) => a-b);
  if (referencePeriod.isOvernight && days.size === 2 && current === previous + 1 && days.get(previous) === 1
      && serials.every(t => Math.floor(t) >= current)
      && serials.some(t => Math.floor(t) === current && minute(t) >= referencePeriod.startMinutes)
      && serials.some(t => Math.floor(t) === current + 1 && minute(t) <= referencePeriod.endMinutes)) {
    return "Une opération isolée de la nuit précédente figure dans l’extraction. Elle est conservée. Vérifie sa date avant le brief.";
  }
  throw new Error("Plusieurs services détectés dans Données. Importe un seul service à la fois. Le dernier match est conservé.");
}

function identify(buffer, agency, periodInput) {
  const { book } = operationalWorkbook(buffer);
  const sheet = book.Sheets["Données"];
  if (!sheet) throw new Error("Onglet Données absent.");
  const values = XLSX.utils.sheet_to_json(sheet, {
    header: 1, range: "A1:H" + (XLSX.utils.decode_range(sheet["!ref"] ?? "A1").e.r + 1), defval: "",
  });
  const sourceRows = values.slice(1);
  rejectIdenticalOperations(sourceRows, sheet["!data"]);
  const serials = sourceRows.map(row => row[1]).filter(Number.isFinite);
  if (!serials.length) throw new Error("Aucune date opérationnelle exploitable.");

  const agencyCode = String(agency ?? "").trim().toUpperCase();
  const baseKey = agencyCode === "01K" ? "montpellier01k" : "agen058old";
  const baseProfile = profiles[baseKey];
  const operationalDay = serial => Math.floor(serial - textMinute(baseProfile.operationalDayStart) / 1440);
  // Identify any dated policy in the import, independently of column H or the selected UI window.
  const referencePeriod = profilePeriod(baseProfile);
  const referenceSerials = serials.filter(serial => inPeriod(serial, referencePeriod));
  const referenceDays = new Set((referenceSerials.length ? referenceSerials : serials).map(serial => iso(operationalDay(serial))));
  const agencyPolicies = Object.hasOwn(datedPolicies, agencyCode) ? datedPolicies[agencyCode] : {};
  const matchingPolicies = [...referenceDays].filter(day => Object.hasOwn(agencyPolicies, day));
  if (matchingPolicies.length && referenceDays.size > 1) {
    throw new Error("Profil métier ambigu : l’extraction mélange une journée avec exclusions datées et d’autres journées. Importe chaque journée séparément.");
  }
  const serviceWarning = checkServiceDates(serials, referencePeriod, operationalDay);
  const datedPolicy = agencyPolicies[matchingPolicies[0]];
  const profileKey = datedPolicy?.profileKey ?? baseKey;
  const profile = structuredClone(profiles[profileKey]);
  const period = profilePeriod(profile, periodInput);

  const serialByDay = Map.groupBy(serials.filter(serial => inPeriod(serial, period)), operationalDay);
  const dominant = [...serialByDay].sort((a, b) => b[1].length - a[1].length || b[0] - a[0])[0];
  const nextMinute = (period.endMinutes + 1) % 1440;
  profile.analysisWindow = {
    kind: "clock",
    start: period.start,
    endExclusive: `${String(Math.floor(nextMinute / 60)).padStart(2, "0")}:${String(nextMinute % 60).padStart(2, "0")}`,
  };
  profile.referenceDate = iso(dominant?.[0] ?? operationalDay(serials[0]));
  profile.configurationId = `local-continuity-${agencyCode.toLowerCase()}-${profileKey}`;
  profile.agencyCode = agency;
  profile.dzPivotScope = "retained-import";

  const temperature = norm(values[0]?.[7]).includes("temperature");
  profile.sourceProfile = temperature ? "temperature-h-v1" : "legacy-filter-h-v0";
  const temperatureCellTypes = temperature
    ? Object.fromEntries(sourceRows.map((_, i) => [i + 2, sheet["!data"]?.[i + 1]?.[7]?.t]))
    : {};
  return {
    profile, period, temperatureCellTypes, serviceWarning, policy: datedPolicy?.exclusions ?? {},
    profileStatus: agencyCode === "058" || agencyCode === "01K" ? "documented" : "unverified",
  };
}
function snapshotCacheKey(sourceDigest, sourceName, agency, params) {
  return JSON.stringify([
    sourceDigest, sourceName, agency, params.start ?? null, params.end ?? null,
    normalizePerformanceCriteria(params.criteria), params.dailyIndicators ?? null,
    params.excludedTravelCodes ?? [], params.loadingExclusions ?? [],
    params.receptionExclusions?.travels ?? [], params.receptionExclusions?.clients ?? [],
  ]);
}

export function buildSnapshotFromWorkbook(buffer,sourceName,agency,params={}){
 try{
  const sourceDigest=crypto.createHash('sha256').update(buffer).digest('hex');
  const key=snapshotCacheKey(sourceDigest,sourceName,agency,params);
  if(cache.has(key)){const snapshot=structuredClone(cache.get(key));snapshot.importedAt=new Date().toISOString();return {ok:true,snapshot};}
  const {profile,policy,period,temperatureCellTypes,profileStatus,serviceWarning}=measurePhase('identify-profile',()=>identify(buffer,agency,params)),criteria=normalizePerformanceCriteria(params.criteria);
  const contract={version:1,revision:1,actor:'local-continuity-policy-v1',evidence:'Existing Excel qualification profiles; local comparison, no daily user approval',effectiveFrom:'2000-01-01',effectiveTo:'2099-12-31',config:profile,
   targets:{zonageMinutes:criteria.zonageMinutes,loadingTargetSeconds:criteria.loadingSeconds,unloadingTargetSeconds:criteria.unloadingSeconds},dzValidation:{status:'unknown'},clientExclusions:{state:'unknown'},recommendations:{passes:'seconds-inclusive-minute',possession:'historical-statistic'}};
  const refs={version:1,revision:1,agencyCode:agency,actor:'local-source',evidence:'A:H: no mandatory supplemental facts',assignments:[],destinations:[],attributedCards:[]};
  const exclusions={globalExcludedTravelCodes:params.excludedTravelCodes??[],loadingExcludedTravelCodes:(params.loadingExclusions??[]).map(x=>typeof x==='string'?x:x.code),receptionExcludedTravelCodes:(params.receptionExclusions?.travels??[]).map(x=>x.code)};
  const result=measurePhase('snapshot-pipeline',()=>buildLot11Snapshot(buffer,contract,refs,{metadata:{sourceName,importedAt:new Date().toISOString()},policy,exclusions,dailyIndicators:params.dailyIndicators??null,leagueTarget:criteria.scoreTargetPercent,historicalContinuity:true}));
  const s=result.snapshot;
  s.hourlyPerformance=historicalArrivalAnnotations(s.hourlyPerformance,result.engine.raw.base.qualified,period);
  s.kpiDictionaryVersion=KPI_DICTIONARY_VERSION;
  s.validation.operationalProfile = { id: profile.configurationId, status: profileStatus };
  if (serviceWarning) s.validation.warnings.push(serviceWarning);
  if (profileStatus === "unverified") {
    s.validation.warnings.push("Profil métier non documenté pour cette agence : les résultats sont provisoires et leur qualification doit être validée.");
  }
  s.candidate.calculationSourceDigest = sourceDigest;
  const segments=[...Map.groupBy(result.engine.rows,r=>r.agencySegment)].sort((a,b)=>b[1].length-a[1].length);
  s.validation.agencySegmentHint=segments[0]?.[0]??null;
  const cards=calculatedCards(result.engine,{temperatureAvailable:profile.sourceProfile==='temperature-h-v1',referenceWindow:profile.loadingReferenceWindow,operationalDayStart:profile.operationalDayStart,agencyCode:agency,temperatureCellTypes});
  s.yellowCards=cards.cards;s.yellowCardAudit=cards.audit;s.candidate.cardAmbiguities=cards.unresolved;s.candidate.yellowCardDecisions=cards.decisions;
  s.candidate.fieldAvailability.yellowCards=cards.audit.matrix.temperatureAvailable?'calculated-from-qualified-source':'loading-calculated-temperature-not-in-source';
  s.candidate.provenance.yellowCards={source:'A:H — loading safeguards v2 + approved collective DECHG temperature v1',status:cards.audit.matrix.temperatureAvailable?'candidate-local':'partial-categories'};
  s.summary.tonnage=s.dailyIndicators?.expedition?.tonnage??null;
  applyHistoricalReception(s,result.engine.rows,period,criteria,params.receptionExclusions??{});
  s.match.date=s.unloadingHourlyAnalysis.night?.startDate??profile.referenceDate;
  const score=evaluateScoreRules(s,defaultScoreRules(),criteria.scoreTargetPercent);
  s.operationalScore.status=score.status;s.operationalScore.goalsFor=score.goalsFor;s.operationalScore.goalsAgainst=score.goalsAgainst;
  s.candidate.exportEligible=score.status==='available';
  s.match.status=score.status!=='available'?'À COMPLÉTER':score.goalsFor>score.goalsAgainst?'MAÎTRISÉ':score.goalsFor===score.goalsAgainst?'À SURVEILLER':'ACTION NÉCESSAIRE';
  const missing=Object.entries(s.operationalScore.indicators).filter(([,v])=>v===null).map(([id])=>({id,label:id,source:'Excel',reason:'Aucune population éligible dans le périmètre historique.'}));
  s.validation.importReadiness={status:missing.length?'partial':'complete',unavailableKpis:missing};
  const seconds=value=>value.split(':').reduce((n,v)=>n*60+Number(v),0);
  const durationOrder=(a,b)=>seconds(b.timePerPosition)-seconds(a.timePerPosition)||a.travelCode.localeCompare(b.travelCode,'fr');
  const loadingByCode=new Map(result.engine.raw.base.loading.travels.map(t=>[t.travelCode,t]));
  for(const detail of s.loadingQuality.loadingDetails){const t=loadingByCode.get(detail.travelCode),minute=t.secondsPerPosition<=9000?Math.floor(t.secondsPerPosition/60)%60:0;
   detail.where=({1:'0',2:'Poteau!',3:'3ème poteau',4:'8ème poteau'})[minute]??'Orbite lunaire';}
  s.loadingQuality.loadingDetails.sort(durationOrder);s.loadingQuality.nonTargetedShots=s.loadingQuality.loadingDetails.filter(t=>t.result==='non cadré');
  s.unloadingDuelQuality.duels.sort(durationOrder);s.unloadingDuelQuality.lostDuels=s.unloadingDuelQuality.duels.filter(t=>t.result==='perdu');
  s.match.periodLabel=period.label;s.match.timeRangeLabel=`${period.start} - ${period.end}`;
  s.operationalScore.loading={status:s.loadingQuality.targeted+s.loadingQuality.offTarget>0?'available':'unavailable',scored:s.loadingQuality.targeted,conceded:s.loadingQuality.offTarget,targetSeconds:criteria.loadingSeconds};
  s.receptionScope.excludedClients=params.receptionExclusions?.clients??[];
  s.receptionScope.excludedTravels=params.receptionExclusions?.travels??[];
  s.loadingScope.excludedTravels=params.loadingExclusions??[];
  s.excludedTravelCodes=params.excludedTravelCodes??[];
  // The interface's refresh contract still consumes this optional legacy detail.
  const lostIds=new Set(result.engine.raw.passes.rows.filter(r=>!r.won).map(r=>r.position));
  const groups=Map.groupBy(s.positions.filter(p=>lostIds.has(p.id)),p=>p.travelCode||'Non renseigné');
  const lostDuels=[...groups].map(([travelCode,positions])=>{const rows=result.engine.rows.filter(r=>(r.travelCode||'Non renseigné')===travelCode),first=Math.min(...rows.map(r=>r.serial)),last=Math.max(...rows.map(r=>r.serial));
   const seconds=Math.round((last-first)*86400/positions.length);return {travelCode,agency:positions[0].agencySegment||'Non renseignée',positions:positions.length,time:new Date(Date.UTC(1899,11,30)+Math.round(first*86400)*1000).toISOString().slice(11,19),timePerPosition:`${String(Math.floor(seconds/60)).padStart(2,'0')}:${String(seconds%60).padStart(2,'0')}`};}).sort((a,b)=>b.positions-a.positions||a.travelCode.localeCompare(b.travelCode,'fr')).slice(0,14);
  s.duelQuality={won:s.summary.duelWon,lost:s.summary.duelTotal-s.summary.duelWon,wonPercent:s.summary.duelRate,lostPercent:s.summary.duelRate===null?null:Math.round((100-s.summary.duelRate)*10)/10,lostDuels};
  const snapshot=normalizeSnapshotContract(s);
  const cachedSnapshot = structuredClone(snapshot);
  cache.set(key, cachedSnapshot);
  // An import without a requested period can also serve a later request for
  // its resolved period. Both keys refer to the same immutable cache value.
  const resolvedKey = snapshotCacheKey(sourceDigest, sourceName, agency, { ...params, start: period.start, end: period.end });
  if (resolvedKey !== key) cache.set(resolvedKey, cachedSnapshot);
  while (cache.size > 8) cache.delete(cache.keys().next().value);
  return {ok:true,snapshot};
 }catch(error){return {ok:false,error:{title:'FICHIER NON IMPORTÉ',message:error.message,action:'Vérifie les colonnes brutes Données!A:H.'}};}
}
export function buildCompositionViewFromWorkbook(buffer,sourceName,agency,params={}){
 const result=buildSnapshotFromWorkbook(buffer,sourceName,agency,params);
 return result.ok?{ok:true,period:normalizeTimeRange(params.start??result.snapshot.match.periodStart,params.end??result.snapshot.match.periodEnd),players:result.snapshot.players,compositionPeriods:result.snapshot.compositionPeriods}:result;
}

// Read-time upgrade of discipline only. Existing imports/snapshots/manual data
// remain untouched on disk; never publish stale v1 sanctions as v2-certified.
export function refreshLocalYellowCards(snapshot, buffer, agency, exclusions = {}) {
 if(snapshot.yellowCardAudit?.ruleVersion==='ah-yellow-v4')return snapshot;
 const period={start:snapshot.match?.periodStart,end:snapshot.match?.periodEnd};
 const result=buffer&&buildSnapshotFromWorkbook(buffer,snapshot.sourceName,agency,{
  ...period,criteria:snapshot.performanceCriteria,...exclusions});
 if(result?.ok){const fresh=result.snapshot;return {...snapshot,yellowCards:fresh.yellowCards,yellowCardAudit:fresh.yellowCardAudit,
  candidate:{...snapshot.candidate,cardAmbiguities:fresh.candidate.cardAmbiguities,yellowCardDecisions:fresh.candidate.yellowCardDecisions,
   fieldAvailability:{...snapshot.candidate?.fieldAvailability,yellowCards:fresh.candidate.fieldAvailability.yellowCards},
   provenance:{...snapshot.candidate?.provenance,yellowCards:fresh.candidate.provenance.yellowCards}}};}
 return {...snapshot,yellowCards:[],yellowCardAudit:{source:'Source A:H indisponible pour vérifier les cartons',ruleVersion:'ah-yellow-v4',sourceAvailable:false,
  temperatureStatus:'source-unavailable',temperatureSourceAvailable:false,byReason:{temperature:0,loading:0,other:0},
  matrix:{temperatureAvailable:false,loadingAvailable:false,temperatureCandidates:null,loadingCandidates:null,incompleteTemperature:null,incompleteLoading:null,unlistedCandidates:[]}}};
}
