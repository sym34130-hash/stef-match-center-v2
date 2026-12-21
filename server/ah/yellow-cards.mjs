// A:H-only discipline safeguards. No changes to KPI populations or arithmetic.
import {clockMinutes as minutes, excelDay as date, nightServiceDate} from './service-profile.mjs';

const dayMillis = 86400000;
const stamp = serial => Math.round(serial * dayMillis);
// Keep the historical displayed second; sanction arithmetic below is separate.
const clock = serial => {
  const second = Math.round(serial % 1 * 86400);
  return [Math.floor(second / 3600) % 24, Math.floor(second / 60) % 60, second % 60]
    .map(value => String(value).padStart(2, '0')).join(':');
};
const signature = r => JSON.stringify([r.operator, r.serial, r.operationType, r.position,
  r.travelCode, r.agencySegment, r.segmentType, r.temperature]);

export function temperatureObservation(value, cellType) {
  if (cellType === 'e') return 'invalid';
  if (value === null || value === undefined || value === '') return 'missing';
  // The actual H sources are numeric observations. Neither text nor an Excel
  // error proves a measurement. Zero and negative numbers remain valid values.
  return typeof value === 'number' && Number.isFinite(value) ? 'recorded' : 'invalid';
}

function countCards(cards) {
  const temperature = cards.filter(c => c.reason === 'Pas de prise de temp').length;
  const loading = cards.filter(c => c.reason === 'Chargement à quai').length;
  return {temperature, loading, other: cards.length - temperature - loading};
}

// Scope the display only after collective checks and individual attribution.
// The original card time must not move when the same operator scans again.
export function yellowCardsForPeriod(snapshot) {
  const {match, yellowCards, yellowCardAudit: audit} = snapshot;
  if (!yellowCards?.length || !match?.periodStart || !match.periodEnd || !audit?.matrix) return snapshot;
  const {periodStart: start, periodEnd: end} = match;
  const serviceDate = match.serviceDate ?? nightServiceDate(snapshot);
  const visible = yellowCards.filter(({time, operationalDate}) => {
    if (serviceDate && operationalDate !== serviceDate) return false;
    // Both bounds are HH:mm in match time. Include the whole final minute, also overnight.
    if (!/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(time)) return false;
    const minute = time.slice(0, 5);
    return start > end ? minute >= start || minute <= end : minute >= start && minute <= end;
  });
  if (visible.length === yellowCards.length) return snapshot;
  const byReason = countCards(visible);
  return {...snapshot, yellowCards: visible, yellowCardAudit: {
    ...audit, byReason, matrix: {
      ...audit.matrix,
      temperatureCandidates: audit.matrix.temperatureAvailable ? byReason.temperature : null,
      loadingCandidates: audit.matrix.loadingAvailable ? byReason.loading : null,
    },
  }};
}

export function calculatedCards(engine, {temperatureAvailable, referenceWindow,
  operationalDayStart = '13:00', agencyCode = '', temperatureCellTypes = {}}) {
  const inReference = r => {
    if (referenceWindow.kind === 'all-import') return true;
    const m = Math.floor(stamp(r.serial) % dayMillis / 60000);
    const a = minutes(referenceWindow.start), b = minutes(referenceWindow.endExclusive);
    return a < b ? m >= a && m < b : m >= a || m < b;
  };
  const dayOf = r => Math.floor(r.serial - minutes(operationalDayStart) / 1440);
  const qualified = engine.raw.base.qualified;
  const rows = qualified.filter(r => r.retained && inReference(r));
  const cards = [], unresolved = [], decisions = [];
  // Approved Lot14E contract: one valid unloading measurement satisfies the collective
  // obligation for this agency/day/travel. CHG H cannot prove truck-box measurement. Qualification controls
  // recipients only, never the validity of another participant's measurement.
  const relevant = qualified.filter(r => r.operationType === 'DECHG'
    && r.travelCode && r.reason !== 'travel-exclusion' && inReference(r));
  const temperatureGroups = Map.groupBy(relevant,
    r => JSON.stringify([agencyCode, dayOf(r), r.travelCode, r.operationType]));
  for (const [, ops] of [...temperatureGroups].sort(([a], [b]) => a.localeCompare(b, 'fr'))) {
    const admissible = ops.filter(r => r.retained);
    const observations = ops.map(r => ({sourceRow: r.sourceRow,
      state: temperatureAvailable ? temperatureObservation(r.temperature, temperatureCellTypes[r.sourceRow]) : 'unavailable'}));
    const recipients = [...new Set(admissible.map(r => r.operator))].sort((a, b) => a.localeCompare(b, 'fr'));
    const decision = {category: 'temperature', agencyCode, travelCode: ops[0].travelCode, operationType: ops[0].operationType,
      operationalDate: date(dayOf(ops[0])), sourceRows: ops.map(r => r.sourceRow),
      admissibleSourceRows: admissible.map(r => r.sourceRow), admissibleOperators: recipients, observations,
      status: 'unverifiable', reason: 'temperature-source-unavailable'};
    if (temperatureAvailable) {
      if (observations.some(o => o.state === 'recorded')) {
        Object.assign(decision, {status: 'satisfied', reason: 'collective-temperature-recorded'});
      } else if (recipients.length) {
        Object.assign(decision, {status: 'confirmed', reason: 'collective-temperature-missing'});
        for (const playerName of recipients) {
          const first = admissible.filter(r => r.operator === playerName).reduce((a, r) => Math.min(a, r.serial), Infinity);
          cards.push({playerName, time: clock(first), reason: 'Pas de prise de temp', travelCode: decision.travelCode,
            operationType: decision.operationType, operationalDate: decision.operationalDate});
        }
      } else {
        Object.assign(decision, {reason: 'temperature-no-admissible-operator'});
        unresolved.push(decision);
      }
    }
    decisions.push(decision);
  }
  for (const t of engine.raw.base.loading.travels) {
    if (!t.eligible || t.excludedFromLoading) continue;
    const sourceIds = new Set(t.sourceRows ?? []);
    const ops = rows.filter(r => sourceIds.has(r.sourceRow) && r.operationType === 'CHG' && r.travelCode === t.travelCode);
    const decision = {category: 'loading', travelCode: t.travelCode,
      operationalDate: date(t.operationalDate), sourceRows: ops.map(r => r.sourceRow),
      admissibleOperators: [...new Set(ops.map(r => r.operator))].sort(),
      status: 'not-card', reason: 'loading-conditions-not-met'};
    if (!ops.length || ops.length !== t.positionRows || !Number.isFinite(t.last)) {
      Object.assign(decision, {status: 'unverifiable', reason: 'loading-source-incomplete'});
    } else {
      const firstMs = Math.min(...ops.map(r => stamp(r.serial)));
      const lastMs = Math.max(...ops.map(r => stamp(r.serial)));
      const uniqueCount = new Set(ops.map(signature)).size;
      const elapsedMs = lastMs - firstMs;
      Object.assign(decision, {firstMs, lastMs, elapsedMs, count: ops.length, uniqueCount,
        // Each endpoint is represented at Date's millisecond precision. Its
        // rounding uncertainty is at most 0.5 ms, hence 1 ms for the difference.
        differenceUncertaintyMs: 1, thresholdMs: 30000 * uniqueCount});
      if (decision.admissibleOperators.length === 1 && elapsedMs > 0) {
        const minimum = 15; // Attested historical COUNT minimum, not distinct positions.
        const allWouldCard = ops.length >= minimum && elapsedMs + 1 < 30000 * ops.length;
        const everyInterpretationCards = uniqueCount >= minimum && elapsedMs + 1 < 30000 * uniqueCount;
        if (everyInterpretationCards) {
          Object.assign(decision, {status: 'confirmed', reason: 'loading-single-qualified-operator-below-30s'});
          cards.push({playerName: decision.admissibleOperators[0], time: clock(t.first),
            reason: 'Chargement à quai', travelCode: t.travelCode, operationalDate: decision.operationalDate});
        } else if (uniqueCount !== ops.length && allWouldCard) {
          Object.assign(decision, {status: 'unverifiable', reason: 'duplicate-sensitive-loading'});
        } else if (uniqueCount >= minimum && elapsedMs < 30000 * uniqueCount && elapsedMs + 1 >= 30000 * uniqueCount) {
          Object.assign(decision, {status: 'unverifiable', reason: 'loading-threshold-source-precision'});
        }
      }
    }
    decisions.push(decision);
    if (decision.status === 'unverifiable') unresolved.push(decision);
  }
  const unique = [...new Map(cards.map(c => [JSON.stringify([agencyCode, c.operationalDate,
    c.reason, c.travelCode, c.playerName, c.operationType]), c])).values()];
  const incompleteLoading = unresolved.filter(d => d.category === 'loading').length;
  const byReason = countCards(unique);
  return {cards: unique, unresolved, decisions, audit: {
    source: 'A:H — cartons confirmés et situations non vérifiables', ruleVersion: 'ah-yellow-v4',
    sourceAvailable: true, // Loading is evaluable; availability remains category-specific.
    temperatureSourceAvailable: temperatureAvailable,
    temperatureStatus: temperatureAvailable ? 'available' : 'source-unavailable',
    temperatureRule: 'collective-dechg-travel-day-all-admissible-v1',
    byReason,
    matrix: {temperatureAvailable, loadingAvailable: true, temperatureCandidates: temperatureAvailable ? byReason.temperature : null,
      loadingCandidates: byReason.loading, incompleteTemperature: temperatureAvailable ? unresolved.filter(d => d.category === 'temperature').length : null,
      incompleteLoading, unlistedCandidates: []}}};
}
