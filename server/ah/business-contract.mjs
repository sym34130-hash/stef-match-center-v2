// Local candidate only. No workbook oracle, historical engine, API or storage.
import { buildLot5Candidates } from './metrics.mjs';
import { validateBusinessConfig } from './source-engine.mjs';

const pct = (n, d) => d ? Math.round(n / d * 1000) / 10 : null;
const day = (serial, config) => Math.floor(serial - Number(config.operationalDayStart.slice(0, 2)) / 24
  - Number(config.operationalDayStart.slice(3)) / 1440);
const dateOf = serial => new Date(Date.UTC(1899, 11, 30) + serial * 86400000).toISOString().slice(0, 10);
const minute = serial => Math.floor(Math.round((serial % 1) * 86400) / 60);
const covers = (window, m) => {
  const start = Number(window.start.slice(0, 2)) * 60 + Number(window.start.slice(3));
  const end = Number(window.endExclusive.slice(0, 2)) * 60 + Number(window.endExclusive.slice(3));
  return start < end ? m >= start && m < end : m >= start || m < end;
};
const contained = (a, b) => Array.from({ length: 1440 }, (_, i) => i)
  .every(i => !covers(a, i) || covers(b, i));
const isoDate = x => /^\d{4}-\d{2}-\d{2}$/.test(x ?? '')
  && Number.isFinite(Date.parse(x)) && new Date(x).toISOString().slice(0, 10) === x;

export function validateLot9Contract(contract) {
  if (contract?.version !== 1) throw new Error('Contrat Lot 9 version 1 requis');
  validateBusinessConfig(contract.config);
  for (const field of ['effectiveFrom', 'effectiveTo'])
    if (!isoDate(contract[field])) throw new Error('Période d’effet invalide');
  if (contract.effectiveFrom > contract.effectiveTo) throw new Error('Période inversée');
  for (const field of ['actor', 'evidence'])
    if (typeof contract[field] !== 'string' || !contract[field].trim()) throw new Error('Traçabilité obligatoire');
  if (!Number.isInteger(contract.revision) || contract.revision < 1) throw new Error('Révision requise');
  for (const field of ['zonageMinutes', 'loadingTargetSeconds', 'unloadingTargetSeconds'])
    if (!Number.isInteger(contract.targets?.[field]) || contract.targets[field] <= 0) throw new Error('Cibles actives requises');
  if (!['unknown', 'confirmed-none', 'configured'].includes(contract.clientExclusions?.state))
    throw new Error('État des exclusions client requis');
  if (contract.clientExclusions.state !== 'unknown'
    && (!contract.clientExclusions.actor?.trim() || !contract.clientExclusions.evidence?.trim()))
    throw new Error('Attestation client requise');
  if (contract.clientExclusions.state === 'configured') {
    const facts = contract.clientExclusions;
    if (!Array.isArray(facts.facts) || !Array.isArray(facts.excludedClients)
      || !facts.excludedClients.every(x => typeof x === 'string' && x.trim())) throw new Error('Faits client requis');
    const keys = new Set();
    for (const f of facts.facts) {
      if (f.agencyCode !== contract.config.agencyCode || !isoDate(f.operationalDate)
        || f.operationalDate < contract.effectiveFrom || f.operationalDate > contract.effectiveTo
        || !f.travelCode?.trim() || !f.clientId?.trim() || !f.source?.trim()) throw new Error('Fait client invalide');
      const key = `${f.operationalDate}\0${f.travelCode}`;
      if (keys.has(key)) throw new Error('Fait client dupliqué ou contradictoire');
      keys.add(key);
    }
  }
  const dz = contract.dzValidation;
  if (!['unknown', 'validated-local'].includes(dz?.status)) throw new Error('Validation portée DZ requise');
  if (dz.status === 'validated-local' && (!['retained-import', 'selected-period'].includes(contract.config.dzPivotScope)
    || dz.scope !== contract.config.dzPivotScope || !dz.evidence?.trim()
    || dz.window?.kind !== 'clock'
    || ![dz.window.start, dz.window.endExclusive].every(t => /^([01]\d|2[0-3]):[0-5]\d$/.test(t ?? ''))
    || dz.window.start === dz.window.endExclusive)) throw new Error('Preuve de portée DZ requise');
  return contract;
}

export function validateLot9Registry(contracts) {
  contracts.forEach(validateLot9Contract);
  for (let i = 0; i < contracts.length; i++) for (let j = i + 1; j < contracts.length; j++) {
    const a = contracts[i], b = contracts[j];
    if (a.config.agencyCode === b.config.agencyCode && a.effectiveFrom <= b.effectiveTo
      && b.effectiveFrom <= a.effectiveTo) throw new Error('Configurations actives chevauchantes');
  }
  return contracts;
}

export function buildLot9Analysis(buffer, contract, options = {}) {
  validateLot9Contract(contract);
  const config = contract.config;
  const candidate = buildLot5Candidates(buffer, config, {
    globalExcludedTravelCodes: options.globalExcludedTravelCodes,
    loadingExcludedTravelCodes: options.loadingExcludedTravelCodes,
    receptionExcludedTravelCodes: options.receptionExcludedTravelCodes, ...contract.targets,
    clientExclusionState: 'unknown' });
  const base = candidate.base;
  const periodMismatch = base.qualified.some(r => {
    const d = dateOf(day(r.serial, config));
    return d < contract.effectiveFrom || d > contract.effectiveTo;
  });
  const invalid = base.invalid.length > 0 || base.unknowns.selectedWithoutOperatorReference.length > 0;
  const sourceBlock = periodMismatch ? 'blocked-effective-period' : invalid ? 'blocked-source' : null;
  const passBlock = sourceBlock ?? (contract.dzValidation.status !== 'validated-local'
    ? 'blocked-unvalidated-dz-scope'
    : !contained(config.analysisWindow, contract.dzValidation.window) ? 'blocked-unvalidated-window' : null);
  const client = contract.clientExclusions;
  const excludedClients = new Set(client.excludedClients ?? []);
  const facts = new Map((client.facts ?? []).map(f => [`${f.operationalDate}\0${f.travelCode}`, f]));
  const travelDetails = candidate.reception.travels.map(travel => {
    const fact = facts.get(`${dateOf(travel.operationalDate)}\0${travel.travelCode}`);
    return { ...travel, clientId: fact?.clientId ?? null,
      clientScopeKnown: client.state === 'confirmed-none' || Boolean(fact),
      excludedByClient: client.state === 'configured' && Boolean(fact && excludedClients.has(fact.clientId)) };
  });
  const missingClientFacts = client.state === 'configured'
    ? travelDetails.filter(t => t.eligible && !t.clientScopeKnown).map(t => t.group) : [];
  const eligible = travelDetails.filter(t => t.eligible && !t.excludedByClient);
  const won = eligible.filter(t => t.withinTarget).length;
  const clientBlock = client.state === 'unknown' ? 'blocked-unknown-client-scope'
    : missingClientFacts.length ? 'blocked-missing-client-facts' : null;
  const selectedIds = new Set(base.selected.sourceRows);
  const rows = base.qualified.filter(r => selectedIds.has(r.sourceRow)
    && !(options.globalExcludedTravelCodes ?? []).includes(r.travelCode));
  const sentinelPositions = [...new Set(rows.filter(r => r.position === '0').map(r => r.position))];
  const possessionBlock = sourceBlock ?? (sentinelPositions.length ? 'blocked-sentinel-position'
    : candidate.possession.percent === null ? candidate.possession.status : null);
  const metric = (raw, block) => ({ status: block ?? (raw === null ? 'unavailable-empty-population' : 'candidate-local'), value: block ? null : raw });
  const operators = [...Map.groupBy(rows, r => r.operator)].map(([operator, operations]) => ({ operator,
    operations: operations.length, distinctPositions: new Set(operations.map(r => r.position).filter(Boolean)).size,
    activities: Object.fromEntries(['CHG', 'ZONAGE', 'DECHG'].map(type => [type, operations.filter(r => r.operationType === type).length])),
    assignment: null }));
  // Arrival is computed before the user window, on permanent retained scope.
  const firsts = new Map();
  for (const r of base.qualified) if (r.retained && r.travelCode
    && !(options.globalExcludedTravelCodes ?? []).includes(r.travelCode)) {
    const k = `${day(r.serial, config)}\0${r.travelCode}`;
    if (!firsts.has(k) || r.serial < firsts.get(k).serial) firsts.set(k, r);
  }
  const arrivals = [...firsts.values()].filter(r => covers(config.analysisWindow, minute(r.serial)))
    .sort((a, b) => a.serial - b.serial || a.travelCode.localeCompare(b.travelCode))
    .map(r => ({ operationalDate: dateOf(day(r.serial, config)), travelCode: r.travelCode,
      firstOperation: r.serial, hour: Math.floor(minute(r.serial) / 60) }));
  return { version: 1, source: 'Données!A:H + explicit versioned contract', configurationId: config.configurationId,
    revision: contract.revision, sourceBlock,
    metrics: { passRate: metric(candidate.passes.percent, passBlock),
      loadingPercent: metric(base.loading.percent, sourceBlock),
      unloadingPercent: metric(pct(won, eligible.length), sourceBlock ?? clientBlock),
      possessionPercent: metric(candidate.possession.percent, possessionBlock) },
    loading: { ...base.loading, travels: base.loading.travels.map(t => ({ ...t,
      exclusionReasons: [t.positionRows < config.loadingMinimumPositionRows && 'below-minimum-rows',
        t.roundedSecondsPerPosition <= 0 && 'nonpositive-rounded-duration',
        !covers(config.analysisWindow, minute(t.first)) && 'arrival-outside-period',
        (options.globalExcludedTravelCodes ?? []).includes(t.travelCode) && 'global-exclusion',
        t.excludedFromLoading && 'loading-exclusion'].filter(Boolean) })) },
    reception: { travels: travelDetails.map(t => ({ ...t, exclusionReasons: [
      t.positionRows < 15 && 'below-minimum-rows', t.durationSeconds <= 0 && 'nonpositive-duration',
      t.excludedByClient && 'client-exclusion'].filter(Boolean) })), missingClientFacts, won, total: eligible.length },
    operations: { rows: rows.length, operators, arrivals, status: sourceBlock ?? 'candidate-local' },
    missing: { yellowCards: null, destinations: null, plannedAssignments: null, pdf106j: null },
    diagnostics: { sentinelPositions, ambiguousGroups: candidate.possession.ambiguousGroups,
      crossDayPositions: candidate.possession.crossDayPositions },
    raw: candidate, official: candidate.official };
}
