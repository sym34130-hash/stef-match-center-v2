import * as XLSX from "xlsx";
import {operationalWorkbook} from "./workbook-source.mjs";
import {boundedMemo,measurePhase} from "./performance.mjs";

// Research-only. The reader accesses Données!A:H (or A:G for the explicit old
// profile). No calculation reads pivot caches, I:U, other sheets or API state.
const SOURCE_HEADERS = ["Opérateur", "Date/Heure de début d'opération", "Type d'opération",
  "N° Position", "Code Voyage", "Agence Segment", "Type Segment"];
const SOURCE_PROFILES = new Map([
  ["temperature-h-v1", "Température saisie"],
  ["legacy-filter-h-v0", "Filtre opérateur"],
]);
const OPERATIONS = new Set(["CHG", "DECHG", "ZONAGE"]);
const normalize = value => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .replace(/[’']/g, " ").replace(/[^a-zA-Z0-9]+/g, " ").trim().toLowerCase().replace(/\s+/g, " ");
const value = raw => String(raw ?? "").trim();
const paris = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit",
  day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
const parisWall = date => {
  const p = Object.fromEntries(paris.formatToParts(date).map(part => [part.type, part.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`;
};
const wallStatus = boundedMemo(serial => {
  const wall = Math.round(Date.UTC(1899, 11, 30) + serial * 86400000);
  const target = new Date(wall).toISOString().slice(0, 19);
  const matches = [3600000, 7200000].filter(offset => parisWall(new Date(wall - offset)) === target);
  return matches.length === 1 ? "valid" : matches.length === 2 ? "ambiguous" : "nonexistent";
});
const clockMinute = serial => Math.floor(Math.round((serial % 1) * 86400) / 60);
const firstMinute = serial => clockMinute(serial) / 1440;
const parseClock = input => {
  if (!/^\d{2}:\d{2}$/.test(input)) throw new Error("Heure HH:MM obligatoire");
  const [hour, minute] = input.split(":").map(Number);
  if (hour > 23 || minute > 59) throw new Error("Heure hors limites");
  return hour * 60 + minute;
};
const inWindow = (serial, window) => {
  if (window.kind === "all-import") return true;
  const now = clockMinute(serial), start = parseClock(window.start), end = parseClock(window.endExclusive);
  return start < end ? now >= start && now < end : now >= start || now < end;
};
const requireWindow = (window, name) => {
  if (window?.kind === "all-import") return;
  if (window?.kind !== "clock" || typeof window.start !== "string" || typeof window.endExclusive !== "string")
    throw new Error(`${name} : fenêtre explicite requise`);
  if (parseClock(window.start) === parseClock(window.endExclusive)) throw new Error(`${name} : fenêtre nulle`);
};
const requirePositiveInteger = (input, name) => {
  if (!Number.isInteger(input) || input <= 0) throw new Error(`${name} : entier positif requis`);
};

export function validateBusinessConfig(config) {
  if (!config || config.contractVersion !== 1) throw new Error("Version du contrat métier inconnue");
  if (!/^[a-z0-9-]{4,80}$/.test(config.configurationId ?? "")
    || !Number.isInteger(config.revision) || config.revision < 1)
    throw new Error("Identifiant et révision de configuration requis");
  if (!SOURCE_PROFILES.has(config.sourceProfile)) throw new Error("Profil source inconnu");
  if (!/^[A-Z0-9]{2,8}$/.test(config.agencyCode ?? "")) throw new Error("Agence invalide");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(config.referenceDate ?? "")) throw new Error("Date de référence requise");
  if (new Date(`${config.referenceDate}T00:00:00Z`).toISOString().slice(0, 10) !== config.referenceDate)
    throw new Error("Date de référence invalide");
  if (config.timeZone !== "Europe/Paris" || config.dstPolicy !== "reject-ambiguous")
    throw new Error("Contrat d'heure française requis");
  for (const name of ["operatorReferenceWindow", "loadingReferenceWindow", "dzReferenceWindow", "analysisWindow"])
    requireWindow(config[name], name);
  if (config.dzPivotScope !== undefined && !["retained-import", "selected-period"].includes(config.dzPivotScope))
    throw new Error("Portée DZ inconnue");
  parseClock(config.operationalDayStart);
  if (!["whole-import", "operational-day"].includes(config.operatorAggregationScope))
    throw new Error("Portée des agrégats opérateur requise");
  if (config.analysisWindow.kind !== "clock") throw new Error("Plage d'analyse horaire requise");
  requirePositiveInteger(config.operatorMinimumDurationSeconds, "operatorMinimumDurationSeconds");
  requirePositiveInteger(config.operatorMinimumOperations, "operatorMinimumOperations");
  requirePositiveInteger(config.loadingMinimumPositionRows, "loadingMinimumPositionRows");
  if (config.receptionFirstMinuteScope !== "all-import" || config.loadingSegmentPolicy !== "nonempty"
    || config.yellowCardPolicy !== "unavailable" || config.missingValuePolicy !== "unavailable")
    throw new Error("Politique métier non prise en charge par ce prototype");
  if (!config.provenance?.evidence || !config.provenance?.reason
    || !["research", "draft", "under-review", "validated-local", "rejected"].includes(config.approval?.status))
    throw new Error("Provenance et statut expérimental requis");
  return config;
}

export function parseConfiguredAh(buffer, config) {
  validateBusinessConfig(config);
  // Read only sheet names first, then the operational sheet. Auxiliary sheets
  // are not inputs and must not inflate the pilot server's working memory.
  const {book, name} = operationalWorkbook(buffer);
  const sheet = book.Sheets[name];
  const readRow = row => Array.from({ length: 8 }, (_, c) => sheet["!data"]?.[row]?.[c]?.v ?? "");
  // An explicitly declared legacy profile has seven operational columns;
  // H was calculated Filtre opérateur and is never an input. Permit a true
  // A:G-only fixture without interpreting H as temperature.
  const legacySevenColumns = config.sourceProfile === "legacy-filter-h-v0" && !value(readRow(0)[7]);
  const expected = legacySevenColumns ? SOURCE_HEADERS : [...SOURCE_HEADERS, SOURCE_PROFILES.get(config.sourceProfile)];
  if (expected.some((header, index) => normalize(readRow(0)[index]) !== normalize(header)))
    throw new Error("Profil A:H incompatible avec le classeur");
  const rows = [], invalid = [];
  for (let i = 1, last = XLSX.utils.decode_range(sheet["!ref"] ?? "A1").e.r; i <= last; i++) {
    const raw = readRow(i).slice(0, config.sourceProfile === "legacy-filter-h-v0" ? 7 : 8);
    if (!raw.slice(0, 7).some(item => value(item))) continue;
    const [operator, serial, operation, position, travel, agency, segment] = raw;
    const type = value(operation).toUpperCase();
    const reason = !value(operator) || !Number.isFinite(serial) || serial <= 0 || !OPERATIONS.has(type)
      ? "critical-field" : wallStatus(serial);
    if (reason !== "valid") { invalid.push({ sourceRow: i + 1, reason }); continue; }
    rows.push({ sourceRow: i + 1, operator: value(operator), serial, operationType: type,
      position: value(position), travelCode: value(travel), agencySegment: value(agency),
      segmentType: value(segment), temperature: config.sourceProfile === "temperature-h-v1"
        ? (raw[7] === "" ? null : raw[7]) : null });
  }
  return { rows, invalid, sourceRows: rows.length + invalid.length };
}

function buildConfiguredAhInternal(buffer, config, { loadingTargetSeconds, globalExcludedTravelCodes = [],
  loadingExcludedTravelCodes = [] } = {}) {
  validateBusinessConfig(config);
  requirePositiveInteger(loadingTargetSeconds, "loadingTargetSeconds");
  const { rows, invalid, sourceRows } = measurePhase('parse-validate-AH',()=>parseConfiguredAh(buffer, config));
  // A repeated code on a later operational day is a different trip. The day
  // boundary comes from the approved configuration, never from a pivot result.
  const dayStart = parseClock(config.operationalDayStart) / 1440;
  const operationalDay = serial => Math.floor(serial - dayStart);
  const scopedKey = (serial, code) => `${operationalDay(serial)}\u0000${code}`;
  const excludedGlobal = new Set(globalExcludedTravelCodes.map(value));
  const included = rows.filter(row => !excludedGlobal.has(row.travelCode));
  const referenceRows = included.filter(row => inWindow(row.serial, config.operatorReferenceWindow));
  const operators = new Map();
  const operatorKey = row => config.operatorAggregationScope === "operational-day"
    ? scopedKey(row.serial, row.operator) : row.operator;
  for (const row of referenceRows) {
    const key = operatorKey(row);
    const old = operators.get(key) ?? { min: Infinity, max: -Infinity, operations: 0 };
    old.min = Math.min(old.min, row.serial); old.max = Math.max(old.max, row.serial);
    old.operations++; operators.set(key, old);
  }
  const operatorExcluded = row => {
    const item = operators.get(operatorKey(row));
    return !item || (item.max - item.min) * 86400 < config.operatorMinimumDurationSeconds - 1e-5
      || item.operations < config.operatorMinimumOperations;
  };
  const firstReceptionMinute = new Map();
  const receptionGroups = Map.groupBy(included.filter(row => row.operationType === "DECHG" && row.position),
    row => scopedKey(row.serial, row.position));
  const ambiguousReceptionKeys = new Set([...receptionGroups]
    .filter(([, items]) => new Set(items.map(row => row.travelCode).filter(Boolean)).size > 1)
    .map(([key]) => key));
  // The researched historical filter uses the first clock minute of a
  // position across the import. Keep that contract for parity; reused
  // positions on other days are reported as unresolved, not silently fixed.
  for (const row of included) if (row.operationType === "DECHG" && row.position)
    firstReceptionMinute.set(row.position,
      Math.min(firstReceptionMinute.get(row.position) ?? Infinity, firstMinute(row.serial)));
  const qualified = rows.map(row => {
    if (excludedGlobal.has(row.travelCode))
      return { ...row, retained: false, reason: "travel-exclusion", receptionAmbiguous: false };
    const operatorRejected = operatorExcluded(row);
    const receptionKey = scopedKey(row.serial, row.position);
    const duplicateReception = row.operationType === "DECHG" && row.position
      && Math.abs(firstMinute(row.serial) - (firstReceptionMinute.get(row.position) ?? -1)) > 1e-7;
    return { ...row, retained: !operatorRejected && !duplicateReception,
      reason: !operators.has(operatorKey(row)) ? "operator-reference-missing"
        : operatorRejected ? "operator-threshold" : duplicateReception ? "reception-not-first-minute" : null,
      receptionAmbiguous: row.operationType === "DECHG" && ambiguousReceptionKeys.has(receptionKey) };
  });
  const selected = qualified.filter(row => row.retained && inWindow(row.serial, config.analysisWindow));
  const selectedWithoutReference = qualified.filter(row => inWindow(row.serial, config.analysisWindow)
    && row.reason === "operator-reference-missing");
  const excludedLoading = new Set(loadingExcludedTravelCodes.map(value));
  const loadingSource = qualified.filter(row => row.retained && row.operationType === "CHG"
    && inWindow(row.serial, config.loadingReferenceWindow) && row.segmentType && row.position && row.travelCode);
  const groups = Map.groupBy(loadingSource, row => scopedKey(row.serial, row.travelCode));
  const travels = [...groups].map(([, operations]) => {
    const travelCode = operations[0].travelCode;
    const operationalDate = operationalDay(operations[0].serial);
    const serials = operations.map(row => row.serial);
    const first = Math.min(...serials), last = Math.max(...serials);
    const positionRows = operations.length;
    const durationSeconds = (last - first) * 86400;
    const secondsPerPosition = durationSeconds / positionRows;
    const roundedSecondsPerPosition = Math.round(secondsPerPosition);
    const eligible = positionRows >= config.loadingMinimumPositionRows && roundedSecondsPerPosition > 0
      && inWindow(first, config.analysisWindow);
    return { travelCode, operationalDate, first, last, positionRows,
      distinctPositions: new Set(operations.map(row => row.position)).size,
      durationSeconds, secondsPerPosition, roundedSecondsPerPosition, eligible,
      withinTarget: eligible && !excludedLoading.has(travelCode) && roundedSecondsPerPosition <= loadingTargetSeconds,
      excludedFromLoading: excludedLoading.has(travelCode),
      operators: [...new Set(operations.map(row => row.operator))].sort(),
      sourceRows: operations.map(row => row.sourceRow) };
  }).sort((a, b) => a.travelCode.localeCompare(b.travelCode));
  const eligible = travels.filter(row => row.eligible && !row.excludedFromLoading);
  const targeted = eligible.filter(row => row.withinTarget).length;
  const warnings = [];
  if (invalid.length) warnings.push("Source rows invalid or ambiguous: official results unavailable");
  if (ambiguousReceptionKeys.size) warnings.push("Reception position has several travel codes on one operational day; reception-dependent KPI blocked");
  if (selectedWithoutReference.length) warnings.push("Selected operators absent from reference window");
  return { contractVersion: 1, status: "experimental", agencyCode: config.agencyCode,
    sourceRows, invalid, warnings, qualified,
    unknowns: { selectedWithoutOperatorReference: selectedWithoutReference.map(row => row.sourceRow),
      positionsWithMultipleReceptionTravels: [...new Set([...ambiguousReceptionKeys]
        .map(key => key.split("\u0000")[1]))], ambiguousReceptionKeys: [...ambiguousReceptionKeys] },
    selected: { rows: selected.length, sourceRows: selected.map(row => row.sourceRow) },
    operatorReference: { rows: referenceRows.length, operators: operators.size },
    loading: { sourceRows: loadingSource.length, travels,
      eligible: eligible.length, targeted, offTarget: eligible.length - targeted,
      percent: eligible.length ? Math.round(targeted / eligible.length * 1000) / 10 : null },
    official: { passRate: null, unloadingPercent: null, possessionPercent: null,
      loadingPercent: null, score: null, yellowCards: null },
  };
}

export function buildConfiguredAh(...args) {return measurePhase('qualify-and-loading',()=>buildConfiguredAhInternal(...args));}
