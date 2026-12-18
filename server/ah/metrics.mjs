import {measurePhase} from './performance.mjs';
import { buildConfiguredAh } from "./source-engine.mjs";

const percent = (won, total) => total ? Math.round(won / total * 1000) / 10 : null;
const clockMinute = serial => Math.floor(Math.round((serial % 1) * 86400) / 60);
const inWindow = (serial, window) => {
  if (window.kind === "all-import") return true;
  const now = clockMinute(serial);
  const [sh, sm] = window.start.split(":").map(Number);
  const [eh, em] = window.endExclusive.split(":").map(Number);
  const start = sh * 60 + sm, end = eh * 60 + em;
  return start < end ? now >= start && now < end : now >= start || now < end;
};
const dayKey = (serial, config) => {
  const [hour, minute] = config.operationalDayStart.split(":").map(Number);
  return Math.floor(serial - (hour * 60 + minute) / 1440);
};
const key = (row, config, field) => `${dayKey(row.serial, config)}\u0000${row[field]}`;
const unique = rows => new Set(rows.map(row => row.travelCode).filter(Boolean));

// Candidate-only calculations. No official snapshot, calculated workbook
// columns, other worksheet or external API is read here.
export function buildLot5Candidates(buffer, config, {
  loadingTargetSeconds, unloadingTargetSeconds, zonageMinutes,
  globalExcludedTravelCodes = [], loadingExcludedTravelCodes = [], receptionExcludedTravelCodes = [],
  clientExclusionState = "unknown",
} = {}) {
  if (!["unknown", "confirmed-none"].includes(clientExclusionState))
    throw new Error("Client exclusions require a confirmed absence or external client facts");
  for (const [name, input] of Object.entries({ unloadingTargetSeconds, zonageMinutes }))
    if (!Number.isInteger(input) || input <= 0) throw new Error(`${name} : cible positive requise`);
  const base = buildConfiguredAh(buffer, config, { loadingTargetSeconds,
    globalExcludedTravelCodes, loadingExcludedTravelCodes });
  return buildCandidatesFromConfiguredBase(base, config, { unloadingTargetSeconds, zonageMinutes,
    globalExcludedTravelCodes, receptionExcludedTravelCodes, clientExclusionState });
}

// Experimental seam: reuse the same formulas with an explicitly qualified base.
function buildCandidatesFromConfiguredBaseInternal(base, config, {
  unloadingTargetSeconds, zonageMinutes, globalExcludedTravelCodes = [], receptionExcludedTravelCodes = [],
  clientExclusionState = "unknown",
  qualifiedPopulationOnly = false,
}) {
  const selectedRows = new Set(base.selected.sourceRows);
  const globalExcluded = new Set(globalExcludedTravelCodes);
  const receptionExcluded = new Set(receptionExcludedTravelCodes);
  const referenceRows = base.qualified.filter(row => row.reason !== "travel-exclusion" && !globalExcluded.has(row.travelCode));
  const rows = referenceRows.filter(row => selectedRows.has(row.sourceRow));

  // The historical position presence lookup is independent of the active
  // match period. DZ uses the filtered pivot reference, not the user window.
  const zonedPositions = new Set(referenceRows.filter(row => row.operationType === "ZONAGE"
    && row.position).map(row => row.position));
  const dzRows = referenceRows.filter(row => (config.dzPivotScope === "selected-period"
    ? selectedRows.has(row.sourceRow) : row.retained) && row.position
    && inWindow(row.serial, config.dzReferenceWindow));
  const dzByPosition = new Map([...Map.groupBy(dzRows, row => row.position)]
    .map(([position, operations]) => {
      const receptions = operations.filter(row => row.operationType === "DECHG").map(row => clockMinute(row.serial));
      const zonages = operations.filter(row => row.operationType === "ZONAGE").map(row => clockMinute(row.serial));
      const firstReception = Math.min(...receptions), firstZonage = Math.min(...zonages);
      return [position, receptions.length && zonages.length && firstZonage >= firstReception
        ? (firstZonage - firstReception) * 60 : null];
    }));
  const scoring = rows.filter(row => row.position && zonedPositions.has(row.position));
  const passRows = scoring.map(row => ({ sourceRow: row.sourceRow, operationType: row.operationType,
    hour: Math.floor(clockMinute(row.serial) / 60), position: row.position,
    dzSeconds: dzByPosition.get(row.position) ?? null,
    won: (dzByPosition.get(row.position) ?? Infinity) <= zonageMinutes * 60 }));
  const passed = passRows.filter(row => row.won).length;
  const hourly = [...Map.groupBy(passRows, row => row.hour)]
    .map(([hour, items]) => ({ hour, won: items.filter(item => item.won).length,
      total: items.length, rate: percent(items.filter(item => item.won).length, items.length) }))
    .sort((a, b) => a.hour - b.hour);
  const hourlyDechg = [...Map.groupBy(passRows.filter(row => row.operationType === "DECHG"), row => row.hour)]
    .map(([hour, items]) => ({ hour, won: items.filter(item => item.won).length,
      total: items.length, rate: percent(items.filter(item => item.won).length, items.length) }))
    .sort((a, b) => a.hour - b.hour);
  // The continuity path excludes missing-reference operators row by row.
  // Their presence must not invalidate an independently qualified population.
  // Research contracts retain their original fail-closed gate.
  const passes = base.invalid.length || (!qualifiedPopulationOnly && base.unknowns.selectedWithoutOperatorReference.length)
    ? { status: "blocked-invalid-or-unqualified-source", won: null, total: null, percent: null,
      hourly: null, hourlyDechg: null, rows: [] }
    : { status: "candidate", won: passed, total: passRows.length, percent: percent(passed, passRows.length),
      hourly, hourlyDechg, rows: passRows,
      unavailableDz: passRows.filter(row => row.dzSeconds === null).length };

  const receptionRows = rows.filter(row => row.operationType === "DECHG" && row.travelCode
    && row.segmentType.toUpperCase() !== "AQ" && !receptionExcluded.has(row.travelCode));
  const groups = Map.groupBy(receptionRows, row => key(row, config, "travelCode"));
  const travels = [...groups].map(([group, operations]) => {
    const first = Math.min(...operations.map(row => row.serial));
    const last = Math.max(...operations.map(row => row.serial));
    const durationSeconds = Math.round((last - first) * 86400);
    const positions = new Set(operations.map(row => row.position));
    const eligible = operations.length >= 15 && durationSeconds > 0;
    return { group, operationalDate: dayKey(first, config), travelCode: operations[0].travelCode,
      first, last, positionRows: operations.length, distinctPositions: positions.size,
      durationSeconds, secondsPerPosition: durationSeconds / operations.length, eligible,
      withinTarget: eligible && durationSeconds / operations.length <= unloadingTargetSeconds,
      sourceRows: operations.map(row => row.sourceRow) };
  }).sort((a, b) => a.first - b.first || a.travelCode.localeCompare(b.travelCode));
  const eligible = travels.filter(travel => travel.eligible);
  const reception = { status: clientExclusionState === "confirmed-none"
    ? "candidate-confirmed-no-client-exclusions" : "candidate-unverified-client-scope",
    clientExclusionState, sourceRows: receptionRows.length,
    excludedQuayRows: rows.filter(row => row.operationType === "DECHG"
      && row.segmentType.toUpperCase() === "AQ").length,
    eligible: eligible.length, won: eligible.filter(travel => travel.withinTarget).length,
    lost: eligible.filter(travel => !travel.withinTarget).length,
    percent: percent(eligible.filter(travel => travel.withinTarget).length, eligible.length), travels };

  const positions = Map.groupBy(rows.filter(row => row.position), row => key(row, config, "position"));
  const possessionDetails = [];
  for (const [group, operations] of positions) {
    const receptions = operations.filter(row => row.operationType === "DECHG");
    if (!receptions.length) continue;
    const travelsForPosition = unique(receptions);
    const first = Math.min(...receptions.map(row => row.serial));
    const zones = operations.filter(row => row.operationType === "ZONAGE").map(row => row.serial);
    const zonage = zones.filter(serial => serial >= first).sort((a, b) => a - b)[0] ?? null;
    possessionDetails.push({ group, position: receptions[0].position, receptionAt: first,
      zonageAt: zonage, ambiguous: travelsForPosition.size > 1 || receptions.some(row => !row.travelCode),
      receivedTravelCodes: [...travelsForPosition].sort(), zoned: zonage !== null });
  }
  const sourceAmbiguities = new Set(base.unknowns.ambiguousReceptionKeys);
  const ambiguousGroups = new Set(possessionDetails.filter(item => item.ambiguous
    || sourceAmbiguities.has(item.group)).map(item => item.group));
  const crossDayPositions = [...Map.groupBy(rows.filter(row => row.position), row => row.position)]
    .filter(([, operations]) => new Set(operations.map(row => dayKey(row.serial, config))).size > 1
      && operations.some(row => row.operationType === "DECHG")
      && operations.some(row => row.operationType === "ZONAGE"))
    .map(([position]) => position);
  const blocked = ambiguousGroups.size > 0 || crossDayPositions.length > 0;
  const zoned = possessionDetails.filter(item => item.zoned).length;
  const possession = { status: blocked ? "blocked-ambiguous-position" : "candidate",
    received: possessionDetails.length, zoned, unzoned: possessionDetails.length - zoned,
    ambiguous: ambiguousGroups.size + crossDayPositions.length,
    ambiguousGroups: [...ambiguousGroups], crossDayPositions,
    percent: blocked ? null : percent(zoned, possessionDetails.length),
    details: possessionDetails };
  return { status: "experimental-only", source: "Données!A:H + explicit config", base,
    passes, reception, possession,
    official: { passRate: null, loadingPercent: null, unloadingPercent: null, possessionPercent: null,
      score: null } };
}

export function buildCandidatesFromConfiguredBase(...args) {return measurePhase('KPI-core',()=>buildCandidatesFromConfiguredBaseInternal(...args));}
