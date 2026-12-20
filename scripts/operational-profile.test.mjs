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
