import * as XLSX from "xlsx";
import { buildReceptionCohort } from "./reception-cohort.mjs";
import { prepareReceptionScope } from "./reception-exclusions.mjs";
import { selectNight, buildOperationalAnalyses } from "./operational-analysis.mjs";

// Experimental source-only engine. Its candidate values must never be used as
// official KPI until the missing Excel filter and TCD contracts are supplied.
const HEADERS = ["Opérateur", "Date/Heure de début d'opération", "Type d'opération",
  "N° Position", "Code Voyage", "Agence Segment", "Type Segment", "Température saisie"];
const TYPES = new Set(["CHG", "DECHG", "ZONAGE"]);
const PARIS = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris",
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  second: "2-digit", hourCycle: "h23" });
const normalize = value => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .replace(/[’']/g, " ").replace(/[^a-zA-Z0-9]+/g, " ").trim().toLowerCase().replace(/\s+/g, " ");
const text = value => String(value ?? "").trim();
const rate = (n, d) => d ? Math.round(n / d * 1000) / 10 : null;
const parisParts = date => Object.fromEntries(PARIS.formatToParts(date).map(part => [part.type, part.value]));
const serialClock = serial => {
  if (typeof serial !== "number" || !Number.isFinite(serial) || serial <= 0) return { date: null, reason: "date_invalide" };
  const wall = Math.round(Date.UTC(1899, 11, 30) + serial * 86400000);
  const wanted = new Date(wall).toISOString().slice(0, 19);
  const candidates = [3600000, 7200000].map(offset => new Date(wall - offset)).filter(date => {
    const p = parisParts(date);
    return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}` === wanted;
  });
  return candidates.length === 1 ? { date: candidates[0], reason: null }
    : { date: null, reason: candidates.length ? "heure_ete_hiver_ambigue" : "heure_locale_inexistante" };
};
const inPeriod = (date, start, end) => {
  const p = parisParts(date);
  const minute = Number(p.hour) * 60 + Number(p.minute);
  return end < start ? minute >= start || minute <= end : minute >= start && minute <= end;
};
const minuteValue = value => {
  if (!/^\d{2}:\d{2}$/.test(value)) throw new Error("Plage HH:MM requise.");
  const [h, m] = value.split(":").map(Number);
  if (h > 23 || m > 59 || m % 30) throw new Error("Plage invalide ou hors pas de 30 minutes.");
  return h * 60 + m;
};

export function inspectAhContract(buffer) {
  const book = XLSX.read(buffer, { type: "buffer", cellDates: false, cellFormula: false });
  const name = book.SheetNames.find(sheet => normalize(sheet) === "donnees");
  if (!name) return { ok: false, reason: "Onglet Données absent." };
  const matrix = XLSX.utils.sheet_to_json(book.Sheets[name], { header: 1, raw: true, defval: "", blankrows: false });
  if (matrix.length < 2) return { ok: false, reason: "Aucune ligne source." };
  const actual = matrix[0].slice(0, 8).map(normalize);
  const expected = HEADERS.map(normalize);
  const wrong = expected.flatMap((header, index) => actual[index] === header ? [] : [{ column: String.fromCharCode(65 + index), expected: HEADERS[index], actual: matrix[0][index] ?? "" }]);
  if (wrong.length) return { ok: false, reason: "Contrat A:H non conforme.", wrong };
  return { ok: true, matrix };
}

function positionCandidate(rows, targetSeconds) {
  const groups = Map.groupBy(rows, row => row.position);
  let qualifiable = 0, won = 0, noReception = 0, noLaterZonage = 0;
  for (const operations of groups.values()) {
    const reception = operations.filter(row => row.operationType === "DECHG").sort((a, b) => a.startedAt - b.startedAt)[0];
    if (!reception) { noReception++; continue; }
    const zone = operations.filter(row => row.operationType === "ZONAGE" && row.startedAt >= reception.startedAt)
      .sort((a, b) => a.startedAt - b.startedAt)[0];
    if (!zone) { noLaterZonage++; continue; }
    qualifiable++;
    if (Math.round((zone.startedAt - reception.startedAt) / 1000) <= targetSeconds) won++;
  }
  return { population: "positions_uniques_avec_reception_et_zonage", won, total: qualifiable,
    rate: rate(won, qualifiable), noReception, noLaterZonage, officialEquivalent: false };
}

function possessionCandidate(rows) {
  const received = new Map(), zoned = new Map();
  for (const row of rows) {
    if (row.operationType === "DECHG") {
      const old = received.get(row.position);
      if (!old || row.startedAt < old) received.set(row.position, row.startedAt);
    }
    if (row.operationType === "ZONAGE") {
      const items = zoned.get(row.position) ?? [];
      items.push(row.startedAt);
      zoned.set(row.position, items);
    }
  }
  let matched = 0;
  for (const [position, start] of received) if (zoned.get(position)?.some(date => date >= start)) matched++;
  return { matched, reception: received.size, rate: rate(matched, received.size), officialEquivalent: false };
}

function chronologyCandidate(rows, type, targetSeconds) {
  const grouped = Map.groupBy(rows.filter(row => row.operationType === type && row.travelCode), row => row.travelCode);
  const travels = [];
  for (const [travelCode, operations] of grouped) {
    if (operations.length < 15) continue;
    const dates = operations.map(row => +row.startedAt);
    const elapsedSeconds = Math.round((Math.max(...dates) - Math.min(...dates)) / 1000);
    if (elapsedSeconds <= 0) continue;
    const secondsPerPosition = elapsedSeconds / operations.length;
    travels.push({ travelCode, positions: operations.length, elapsedSeconds, secondsPerPosition,
      withinTarget: secondsPerPosition <= targetSeconds });
  }
  return { population: type + "_chronologie_brute", travels, won: travels.filter(row => row.withinTarget).length,
    total: travels.length, rate: rate(travels.filter(row => row.withinTarget).length, travels.length),
    officialEquivalent: false };
}

export function buildAhExperiment(buffer, { agencyCode, start = "13:00", end = "22:30", criteria = {},
  excludedTravelCodes = [], receptionExclusions = {}, loadingExclusions = [] } = {}) {
  const source = inspectAhContract(buffer);
  if (!source.ok) return source;
  const startMinutes = minuteValue(start), endMinutes = minuteValue(end);
  if (startMinutes === endMinutes) throw new Error("La plage horaire doit avoir une durée positive.");
  const period = { start, end, startMinutes, endMinutes, isOvernight: endMinutes < startMinutes, label: `${start}-${end}` };
  const excluded = new Set(excludedTravelCodes.map(text));
  const rows = [], invalid = [], ambiguous = [];
  let sourceRows = 0;
  for (let index = 1; index < source.matrix.length; index++) {
    const raw = source.matrix[index];
    if (!raw.slice(0, 7).some(value => text(value))) continue;
    sourceRows++;
    const [operator, serial, operation, position, voyage, agency, segment] = raw;
    const operationType = text(operation).toUpperCase();
    const parsed = serialClock(serial);
    if (!text(operator) || !TYPES.has(operationType) || !text(position) || !parsed.date) {
      const item = { row: index + 1, reason: parsed.reason ?? "champ_critique_ou_type_invalide" };
      (parsed.reason === "heure_ete_hiver_ambigue" ? ambiguous : invalid).push(item);
      continue;
    }
    rows.push({ operator: text(operator), startedAt: parsed.date, operationType, position: text(position),
      travelCode: text(voyage), agencySegment: text(agency), segmentType: text(segment),
      temperature: raw[7] === "" ? null : raw[7] });
  }
  const selected = rows.filter(row => inPeriod(row.startedAt, startMinutes, endMinutes) && !excluded.has(row.travelCode));
  const reception = prepareReceptionScope(selectNight(selected, period).selectedRows, receptionExclusions,
    { clientColumnPresent: false });
  const receptionTrips = buildReceptionCohort(reception.rows, criteria.unloadingSeconds ?? 60).travels;
  const unloading = { won: receptionTrips.filter(trip => !trip.offTarget).length, total: receptionTrips.length,
    rate: rate(receptionTrips.filter(trip => !trip.offTarget).length, receptionTrips.length), travels: receptionTrips,
    officialEquivalent: false };
  const loadingRows = selected.filter(row => !loadingExclusions.includes(row.travelCode));
  const metrics = {
    passPositionCandidate: positionCandidate(selected, (criteria.zonageMinutes ?? 30) * 60),
    loadingChronologyCandidate: chronologyCandidate(loadingRows, "CHG", criteria.loadingSeconds ?? 165),
    unloadingCandidate: unloading,
    possessionCandidate: possessionCandidate(selected),
  };
  const analyses = buildOperationalAnalyses({ rows: selected, period, criteria: {
    zonageMinutes: criteria.zonageMinutes ?? 30, unloadingSeconds: criteria.unloadingSeconds ?? 60 },
    loadingQuality: null, receptionExcludedCodes: reception.excludedTravelCodes });
  return {
    ok: true, experimental: true, agencyCode: text(agencyCode), period,
    source: { sourceRows, validRows: rows.length, invalidRows: invalid.length, ambiguousRows: ambiguous.length,
      invalid: invalid.slice(0, 20), ambiguous: ambiguous.slice(0, 20) },
    selected: { rows: selected.length, positions: new Set(selected.map(row => row.position)).size,
      players: new Set(selected.map(row => row.operator)).size,
      travels: new Set(selected.map(row => row.travelCode).filter(Boolean)).size },
    candidate: { ...metrics, zonageDiagnostic: analyses.zonageDiagnostic ?? null },
    official: { passRate: null, loadingPercent: null, unloadingPercent: null, possessionPercent: null,
      score: null, yellowCards: null, destinations: null },
    unavailableReasons: [
      "Filtre opérateur et Poz non zonées absents de A:H : population officielle non certifiée.",
      "TC/poz brut du TCD PPT absent : Tirs cadrés non certifiés.",
      "Attribution et motif des cartons absents : aucun carton inféré depuis H.",
      "Destination et client de tri explicites absents de A:H.",
      "Heure Europe/Paris ambiguë au retour d'heure d'hiver : lignes signalées, jamais devinées.",
    ],
  };
}
