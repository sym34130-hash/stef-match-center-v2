import test from "node:test";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { buildSnapshotFromWorkbook, refreshLocalYellowCards } from "../server/ah/application.mjs";
import { profileCalculation } from "../server/ah/performance.mjs";
import { headers, pilotRows, serial } from "../tests/fixtures/pilot-workbook.mjs";

function workbook(rows, schema) {
  const values = rows.map(row => schema === "temperature" ? row : row.slice(0, 7));
  const columns = schema === "legacy" ? [...headers.slice(0, 7), "Filtre opérateur"]
    : schema === "short" ? headers.slice(0, 7) : headers;
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([columns, ...values]), "Données");
  return XLSX.write(book, { type: "buffer", bookType: "xlsx" });
}

function snapshot(rows, agency, schema, params) {
  const result = buildSnapshotFromWorkbook(workbook(rows, schema), "synthetic.xlsx", agency, params);
  assert.equal(result.ok, true, result.error?.message);
  return result.snapshot;
}

function businessFields(s) {
  return Object.fromEntries([
    "summary", "operationalScore", "positions", "players", "compositionPeriods",
    "hourlyPerformance", "overallHourlyPerformance", "loadingQuality", "unloadingQuality",
    "unloadingDuelQuality", "zonageDiagnostic",
  ].map(key => [key, s[key]]));
}

test("yellow cards follow each recipient's original time, including the last selected minute", () => {
  const rows = pilotRows();
  const operator = rows[0][0];
  const at = seconds => serial("2026-11-10", 14 * 3600 + seconds);
  const add = (name, seconds, trip, temperature = null) =>
    rows.push([name, at(seconds), "DECHG", "SYN-" + rows.length, trip, "058", "EX", temperature]);
  // A second admissible operator shares the trip. A later scan must not move the first card.
  for (let i = 0; i < 70; i++) rows.push(["SECOND", at(i * 180), "ZONAGE", "REF-" + i, "", "058", "EX", null]);
  add(operator, -1, "SHARED");
  add(operator, 120, "SHARED");
  add("SECOND", 0, "SHARED");
  add(operator, 1859, "END");
  add(operator, 1860, "AFTER");
  // A measurement anywhere on the same trip protects everyone, even from a non-qualified operator.
  add("EXTRA", -60, "EARLY-READING", 0);
  add(operator, 90, "EARLY-READING");
  add(operator, 180, "LATE-READING");
  add("EXTRA", 3600, "LATE-READING", -2);
  const period = { start: "14:00", end: "14:30" };
  const narrow = snapshot(rows, "058", "temperature", period);
  assert.deepEqual(narrow.yellowCards.map(c => [c.travelCode, c.playerName, c.time]), [
    ["END", operator, "14:30:59"], ["SHARED", "SECOND", "14:00:00"],
  ]);
  assert.deepEqual(narrow.yellowCardAudit.byReason, { temperature: 2, loading: 0, other: 0 });
  assert.equal(narrow.yellowCardAudit.matrix.temperatureCandidates, 2);
  const full = snapshot(rows, "058", "temperature");
  assert.equal(full.yellowCards.filter(c => c.travelCode === "SHARED").length, 2);
  const decisions = s => s.candidate.yellowCardDecisions.filter(d => d.category === "temperature");
  assert.deepEqual(decisions(narrow), decisions(full));
  assert.deepEqual(snapshot(rows, "058", "temperature", period).yellowCards, narrow.yellowCards);
  const legacy = snapshot(rows, "058", "short", period);
  assert.equal(legacy.yellowCardAudit.matrix.temperatureCandidates, null);
  assert.deepEqual(legacy.yellowCards, []);
  assert.deepEqual(businessFields(narrow), businessFields(legacy));
});

test("yellow cards span midnight without cutting off temperature evidence or moving the day boundary", () => {
  const rows = pilotRows("01K", { startHour: 22 });
  const add = (seconds, trip, temperature = null) => rows.push([
    rows[0][0], serial("2026-11-11", seconds), "DECHG", "NIGHT-" + rows.length, trip, "01K", "EX", temperature,
  ]);
  add(-1801, "BEFORE");
  add(-1800, "START");
  add(-60, "PROTECTED");
  add(0, "MIDNIGHT");
  add(1859, "END");
  add(1860, "AFTER");
  add(2400, "PROTECTED", 0);
  const night = snapshot(rows, "01K", "temperature", { start: "23:30", end: "00:30" });
  assert.deepEqual(night.yellowCards.map(c => c.time).sort(), ["00:00:00", "00:30:59", "23:30:00"]);
  assert.ok(night.yellowCards.every(c => c.operationalDate === "2026-11-10"));
  assert.equal(night.yellowCardAudit.byReason.temperature, 3);
  const stored = { ...night, yellowCards: [...night.yellowCards, { ...night.yellowCards[0], time: "" }] };
  assert.deepEqual(refreshLocalYellowCards(stored, null, "01K").yellowCards, night.yellowCards);
  assert.equal(stored.yellowCards.length, 4);
});

test("the header keeps the service date without changing the saved date of a morning slice", () => {
  const rows = pilotRows("01K", { date: "2026-12-31", startHour: 22 });
  const afterMidnight = { start: "00:00", end: "06:30" };
  const full = snapshot(rows, "01K", "temperature");
  assert.equal(full.match.date, "2026-12-31");
  assert.equal(full.match.serviceDate, full.match.date);
  for (const schema of ["temperature", "short"]) {
    const morning = snapshot([...rows].reverse(), "01K", schema, afterMidnight);
    assert.equal(morning.match.serviceDate, full.match.date);
    assert.equal(morning.match.date, "2027-01-01");
    assert.equal(morning.match.lastOperation, full.match.lastOperation);
  }
  const noCards = snapshot(rows, "01K", "short", { start: "23:00", end: "00:00" });
  assert.deepEqual(noCards.yellowCards, []);
  assert.equal(noCards.match.serviceDate, full.match.date);
  const day = snapshot(pilotRows(), "058", "temperature");
  assert.equal(day.match.date, "2026-11-10");
  assert.equal(day.match.serviceDate, undefined);
});

test("an isolated trace from the previous night cannot issue a card on the active service", () => {
  const rows = pilotRows("01K", { date: "2026-12-31", startHour: 22 });
  const first = rows[0][0];
  const morning = serial("2027-01-01", 3 * 3600 + 37 * 60 + 37);
  // Same trip, two services. Only the current trip has a reading, outside the selected slice.
  rows.push([first, morning - 1, "DECHG", "PREV", "SHARED", "01K", "EX", null],
    [first, morning, "DECHG", "CURRENT", "SHARED", "01K", "EX", null],
    ["OTHER", morning + 1 / 24, "DECHG", "READING", "SHARED", "01K", "EX", 0],
    [first, morning + 10 / 86400, "DECHG", "MISSING", "CURRENT-ONLY", "01K", "EX", null]);
  const full = snapshot(rows, "01K", "temperature");
  assert.match(full.validation.warnings.join(" "), /isolée/);
  const decisions = full.candidate.yellowCardDecisions.filter(d => d.travelCode === "SHARED");
  assert.deepEqual(decisions.map(d => [d.operationalDate, d.status]),
    [["2026-12-30", "confirmed"], ["2026-12-31", "satisfied"]]);
  assert.deepEqual(full.yellowCards.map(c => c.travelCode).sort(), ["CHG-FAST", "CURRENT-ONLY", "DECHG-OK"]);
  assert.deepEqual(full.yellowCardAudit.byReason, { temperature: 2, loading: 1, other: 0 });
  for (const [start, end] of [["23:30", "04:00"], ["00:00", "06:30"], ["03:30", "04:00"]]) {
    const s = snapshot([...rows].reverse(), "01K", "temperature", { start, end });
    assert.equal(s.match.serviceDate, "2026-12-31");
    const expected = start === "03:30" ? ["CURRENT-ONLY"] : ["CHG-FAST", "CURRENT-ONLY"];
    assert.deepEqual(s.yellowCards.map(c => c.travelCode).sort(), expected);
    assert.ok(s.yellowCards.every(c => c.operationalDate === "2026-12-31"));
    assert.equal(s.yellowCardAudit.matrix.temperatureCandidates, 1);
    assert.equal(s.yellowCardAudit.matrix.loadingCandidates, expected.length - 1);
  }
  const short = snapshot(rows, "01K", "short");
  assert.deepEqual(short.yellowCards.map(c => c.travelCode), ["CHG-FAST"]);
  assert.equal(short.yellowCardAudit.matrix.temperatureCandidates, null);
  assert.deepEqual(businessFields(short), businessFields(full));
});

test("narrowing to the previous trace alone cannot change the imported night, including on v4 reload", () => {
  const rows = pilotRows("01K", { startHour: 22 });
  rows.unshift([rows[0][0], serial("2026-11-10", 3 * 3600 + 37 * 60), "DECHG", "PAST", "PAST", "01K", "EX", null]);
  const narrow = snapshot(rows, "01K", "temperature", { start: "03:30", end: "04:00" });
  assert.equal(narrow.summary.sourceRows, rows.length);
  assert.deepEqual(narrow.yellowCards, []);
  assert.equal(narrow.yellowCardAudit.matrix.temperatureCandidates, 0);
  const full = snapshot(rows, "01K", "temperature");
  const old = structuredClone(full);
  old.yellowCards.push({ ...full.yellowCards[0], travelCode: "PAST", time: "03:37:00", operationalDate: "2026-11-09" });
  old.yellowCardAudit.byReason.temperature++;
  old.yellowCardAudit.matrix.temperatureCandidates++;
  const refreshed = refreshLocalYellowCards(old, null, "01K");
  assert.deepEqual(refreshed.yellowCards, full.yellowCards);
  assert.deepEqual(refreshed.yellowCardAudit, full.yellowCardAudit);
  assert.equal(old.yellowCards.length, full.yellowCards.length + 1);
  assert.deepEqual(businessFields(refreshed), businessFields(full));
});

test("a previous reading cannot excuse a new unloading, even for the same trip and time", () => {
  const rows = pilotRows("01K", { startHour: 22 });
  const scan = serial("2026-11-10", 3 * 3600);
  rows.push([rows[0][0], scan, "DECHG", "YESTERDAY", "REPEAT", "01K", "EX", 0],
    [rows[0][0], scan + 1, "DECHG", "TODAY", "REPEAT", "01K", "EX", null]);
  const period = { start: "03:00", end: "03:30" };
  const morning = snapshot(rows, "01K", "temperature", period);
  assert.deepEqual(morning.yellowCards.map(c => [c.operationalDate, c.travelCode, c.time]),
    [["2026-11-10", "REPEAT", "03:00:00"]]);
  assert.deepEqual(snapshot(rows, "01K", "temperature", { ...period, excludedTravelCodes: ["REPEAT"] }).yellowCards, []);
  assert.deepEqual(snapshot(rows, "01K", "temperature", period).yellowCards, morning.yellowCards);
});

test("widening a daytime window to noon keeps cards before the agency's 13:00 boundary", () => {
  const rows = pilotRows();
  rows.push([rows[0][0], serial("2026-11-10", 12 * 3600), "DECHG", "EARLY", "EARLY", "058", "EX", null]);
  const noon = snapshot(rows, "058", "temperature", { start: "12:00", end: "12:30" });
  assert.deepEqual(noon.yellowCards.map(c => [c.travelCode, c.time]), [["EARLY", "12:00:00"]]);
  assert.ok(snapshot(rows, "058", "temperature").yellowCards.every(c => c.travelCode !== "EARLY"));
});

test("058 dated exclusions use the agency and operating day regardless of column H or the selected window", () => {
  const rows = pilotRows("058", { date: "2026-11-06" });
  const sparse = [...rows[0]];
  sparse[3] = "SYN-SPARSE-POSITION";
  sparse[4] = "SYN-SPARSE-TRIP";
  rows.push(sparse);
  for (const params of [{}, { start: "13:00", end: "17:00" }]) {
    const full = snapshot(rows, "058", "temperature", params);
    assert.equal(full.summary.operations, 140);
    assert.equal(full.yellowCardAudit.temperatureSourceAvailable, true);
    for (const schema of ["short", "empty", "legacy"]) {
      const s = snapshot(rows, "058", schema, params);
      assert.deepEqual(businessFields(s), businessFields(full), schema);
      assert.deepEqual(s.validation.operationalProfile, full.validation.operationalProfile);
      assert.equal(s.yellowCardAudit.temperatureSourceAvailable, schema === "empty");
      assert.equal(s.yellowCardAudit.byReason.loading, full.yellowCardAudit.byReason.loading);
      if (schema !== "empty") assert.equal(s.yellowCardAudit.byReason.temperature, 0);
    }
  }

  const otherDay = rows.map(row => row.map((value, i) => i === 1 ? value + 1 : value));
  assert.equal(snapshot(otherDay, "058", "short").summary.operations, 141);
  const otherAgency = rows.map(row => row.map((value, i) => i === 5 ? "059" : value));
  const other = snapshot(otherAgency, "059", "temperature");
  assert.equal(other.summary.operations, 141);
  assert.equal(other.validation.operationalProfile.status, "unverified");
  assert.match(other.validation.warnings.join(" "), /Profil métier non documenté/);

  const mixed = buildSnapshotFromWorkbook(workbook([...rows, ...otherDay], "short"), "synthetic.xlsx", "058");
  assert.equal(mixed.ok, false);
  assert.match(mixed.error.message, /Profil métier ambigu/);
});

test("global, loading and reception exclusions keep distinct calculation scopes", () => {
  const rows = pilotRows();
  // Keep the remaining operator above the existing minimum duration when a trip is removed.
  rows.push(["OPERATEUR SYNTHETIQUE", rows[0][1], "CHG", "SYN-REFERENCE", "SYN-REFERENCE", "058", "EX", null]);
  const base = snapshot(rows, "058", "temperature");
  const global = snapshot(rows, "058", "temperature", { excludedTravelCodes: ["DECHG-OK"] });
  const reception = snapshot(rows, "058", "temperature", { receptionExclusions: { travels: [{ code: "DECHG-OK" }] } });
  const loading = snapshot(rows, "058", "temperature", { loadingExclusions: [{ code: "CHG-FAST" }] });
  assert.equal(base.summary.operations - global.summary.operations, 40);
  assert.ok(base.hourlyPerformance.some(x => x.arrivingTravelCodes.includes("DECHG-OK")));
  assert.ok(global.hourlyPerformance.every(x => !x.arrivingTravelCodes.includes("DECHG-OK")));
  assert.ok(global.yellowCards.every(x => x.travelCode !== "DECHG-OK"));
  assert.equal(global.summary.duelWon, 0);
  assert.equal(global.zonageDiagnostic.receivedPositions, base.zonageDiagnostic.receivedPositions - 20);
  assert.equal(reception.unloadingDuelQuality.won + reception.unloadingDuelQuality.lost, 2);
  assert.equal(reception.operationalScore.indicators.passRate, base.operationalScore.indicators.passRate);
  assert.deepEqual(reception.players, base.players);
  assert.deepEqual(reception.hourlyPerformance, base.hourlyPerformance);
  assert.deepEqual(reception.yellowCards, base.yellowCards);
  assert.equal(loading.loadingQuality.targeted + loading.loadingQuality.offTarget, 1);
  assert.equal(loading.operationalScore.indicators.passRate, base.operationalScore.indicators.passRate);
  assert.equal(loading.operationalScore.indicators.unloadingPercent, base.operationalScore.indicators.unloadingPercent);
  assert.deepEqual(loading.players, base.players);
  assert.ok(loading.yellowCards.every(x => x.travelCode !== "CHG-FAST"));
});

test("sole excluded ZONAGE removes Passes eligibility but preserves the reception", () => {
  const rows = pilotRows();
  const zone = rows.find(row => row[2] === "ZONAGE" && row[3] === "OK-0");
  zone[4] = "SYN-ONLY-ZONE";
  rows.find(row => row[2] === "DECHG" && row[3] === "OK-0")[4] = "SYN-RECEPTION";
  const criteria = { scoreTargetPercent: 49 };
  const withoutZone = { criteria, excludedTravelCodes: ["SYN-ONLY-ZONE"] };
  const base = snapshot(rows, "058", "temperature", { criteria });
  const excluded = snapshot(rows, "058", "temperature", withoutZone);
  const passes = s => [s.summary.duelWon, s.summary.duelTotal];
  const firstHour = series => [series[0].won, series[0].total];

  assert.deepEqual(passes(base), [40, 80]);
  assert.deepEqual(passes(excluded), [38, 78]);
  assert.deepEqual(firstHour(excluded.hourlyPerformance), [19, 39]);
  assert.deepEqual(firstHour(excluded.overallHourlyPerformance), [38, 58]);
  assert.ok(base.hourlyPerformance[0].arrivingTravelCodes.includes("SYN-RECEPTION"));
  assert.ok(!excluded.hourlyPerformance[0].arrivingTravelCodes.includes("SYN-RECEPTION"));
  assert.equal(excluded.summary.operations, base.summary.operations - 1);
  assert.equal(excluded.summary.operationCounts.DECHG, base.summary.operationCounts.DECHG);
  assert.equal(excluded.summary.positions, base.summary.positions);
  assert.deepEqual(excluded.summary.possessionPositions, { zonage: 39, reception: 60, matched: 39 });
  assert.equal(excluded.summary.possessionPercent, 65);
  assert.equal(excluded.zonageDiagnostic.unqualifiablePositions, base.zonageDiagnostic.unqualifiablePositions + 1);
  const detail = excluded.zonageDiagnostic.details.find(row => row.position === "OK-0");
  assert.equal(detail.travelCode, "SYN-RECEPTION");
  assert.equal(detail.reason, "zonage_absent");
  assert.equal(excluded.operationalScore.goalsFor, base.operationalScore.goalsFor - 1);

  const alternative = zone.map((value, i) => i === 1 ? value + 60 / 86400 : value);
  alternative[4] = "SYN-OTHER-ZONE";
  const retained = snapshot([...rows, alternative], "058", "temperature", withoutZone);
  assert.deepEqual(passes(retained), passes(base));
  assert.deepEqual(retained.summary.possessionPositions, base.summary.possessionPositions);
  assert.ok(retained.hourlyPerformance[0].arrivingTravelCodes.includes("SYN-RECEPTION"));
  assert.equal(retained.zonageDiagnostic.unqualifiablePositions, base.zonageDiagnostic.unqualifiablePositions);

  assert.deepEqual(businessFields(snapshot(rows, "058", "temperature", { criteria, excludedTravelCodes: [] })), businessFields(base));
});

test("global exclusions also scope the first reception and operator reference", () => {
  const rows = pilotRows();
  const reception = rows.find(row => row[2] === "DECHG" && row[3] === "OK-1");
  rows.push([reception[0], reception[1] - 120 / 86400, "DECHG", "OK-1", "SYN-EXCLUDED", "058", "EX", null]);
  const excluded = snapshot(rows, "058", "temperature", { excludedTravelCodes: ["SYN-EXCLUDED"] });
  const disrupted = snapshot(rows, "058", "temperature");
  const base = snapshot(pilotRows(), "058", "temperature");
  assert.notDeepEqual(disrupted.summary.possessionPositions, base.summary.possessionPositions);
  assert.deepEqual(businessFields(excluded), { ...businessFields(base),
    summary: { ...base.summary, sourceRows: base.summary.sourceRows + 1 } });
  const entry = excluded.candidate.qualification.find(row => row.travelCode === "SYN-EXCLUDED");
  assert.equal(entry.reason, "travel-exclusion");
  assert.equal(entry.referenceRows, 140);

  const shortened = snapshot(pilotRows(), "058", "temperature", { excludedTravelCodes: ["CHG-FAST"] });
  assert.equal(shortened.summary.operations, 0);
  const remaining = shortened.candidate.qualification.find(row => row.travelCode === "DECHG-OK");
  assert.equal(remaining.referenceRows, 120);
  assert.equal(remaining.reason, "operator-threshold");
});

test("an import warms its resolved period without crossing criteria or agency keys", () => {
  const file = workbook(pilotRows("058", { date: "2026-12-17" }), "temperature");
  const imported = buildSnapshotFromWorkbook(file, "cache-fixture.xlsx", "058");
  assert.equal(imported.ok, true);
  const { match, performanceCriteria } = imported.snapshot;
  const params = {
    start: match.periodStart, end: match.periodEnd, criteria: performanceCriteria,
    excludedTravelCodes: [], receptionExclusions: { travels: [], clients: [] }, loadingExclusions: [],
  };
  const again = profileCalculation(() => buildSnapshotFromWorkbook(file, "cache-fixture.xlsx", "058", params));
  assert.equal(again.phases["snapshot-pipeline"], undefined);
  assert.deepEqual(businessFields(again.result.snapshot), businessFields(imported.snapshot));
  const otherCriteria = profileCalculation(() => buildSnapshotFromWorkbook(file, "cache-fixture.xlsx", "058", {
    ...params, criteria: { ...performanceCriteria, zonageMinutes: 27 },
  }));
  assert.equal(otherCriteria.phases["snapshot-pipeline"].calls, 1);
  const otherAgency = profileCalculation(() => buildSnapshotFromWorkbook(file, "cache-fixture.xlsx", "059", params));
  assert.equal(otherAgency.phases["snapshot-pipeline"].calls, 1);
  assert.equal(otherAgency.result.snapshot.agency.code, "059");
});
