import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import * as XLSX from "xlsx";
import { buildLot5Candidates } from "../../server/ah/metrics.mjs";
import { evaluateScoreRules } from "../../server/score-rules.mjs";

const config = JSON.parse(fs.readFileSync(new URL("../../config/operational-profiles.json", import.meta.url))).qfc058;
const local = { ...structuredClone(config), operatorMinimumDurationSeconds: 1,
  operatorMinimumOperations: 1 };
const serial = (day, clock) => (Date.parse(`${day}T${clock}Z`) - Date.UTC(1899, 11, 30)) / 86400000;
const line = (day, clock, type, position, travel = "X1") =>
  ["A", serial(day, clock), type, position, travel, "058", "EX", ""];
const workbook = rows => {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([
    ["Opérateur", "Date/Heure de début d'opération", "Type d'opération", "N° Position",
      "Code Voyage", "Agence Segment", "Type Segment", "Température saisie"], ...rows]), "Données");
  return XLSX.write(book, { type: "buffer", bookType: "xlsx" });
};
const run = (rows, extra = {}, c = local) => buildLot5Candidates(workbook(rows), c,
  { loadingTargetSeconds: 165, unloadingTargetSeconds: 60, zonageMinutes: 30, ...extra });

test("DZ A:H: minute Excel, seuil inclus, absence et zonage antérieur", () => {
  const result = run([
    line("2026-11-10", "13:00:59", "DECHG", "P1"),
    line("2026-11-10", "13:30:01", "ZONAGE", "P1"),
    line("2026-11-10", "13:00:00", "DECHG", "P2"),
    line("2026-11-10", "13:30:59", "ZONAGE", "P2"),
    line("2026-11-10", "13:00:00", "DECHG", "P3"),
    line("2026-11-10", "13:31:00", "ZONAGE", "P3"),
    line("2026-11-10", "13:05:00", "ZONAGE", "P4"),
    line("2026-11-10", "13:10:00", "DECHG", "P4"),
    line("2026-11-10", "13:12:00", "DECHG", "P5"),
  ]);
  assert.equal(result.passes.status, "candidate");
  const byPosition = position => result.passes.rows.filter(row => row.position === position);
  assert.deepEqual(byPosition("P1").map(row => row.dzSeconds), [1800, 1800]);
  assert.deepEqual(byPosition("P2").map(row => row.won), [true, true]);
  assert.deepEqual(byPosition("P3").map(row => row.won), [false, false]);
  assert.deepEqual(byPosition("P4").map(row => row.dzSeconds), [null, null]);
  assert.equal(byPosition("P5").length, 0);
  assert.deepEqual([result.passes.won, result.passes.total], [4, 8]);
  assert.equal(result.official.passRate, null);
});

test("DZ reference window is independent of selected analysis window", () => {
  const c = structuredClone(local);
  c.dzReferenceWindow = { kind: "clock", start: "13:00", endExclusive: "14:00" };
  c.analysisWindow = { kind: "clock", start: "13:00", endExclusive: "15:00" };
  const result = run([line("2026-11-10", "13:30:00", "DECHG", "P1"),
    line("2026-11-10", "14:00:00", "ZONAGE", "P1")], {}, c);
  assert.equal(result.passes.total, 2);
  assert.equal(result.passes.won, 0);
  assert.deepEqual(result.passes.rows.map(row => row.dzSeconds), [null, null]);
});

test("client exclusion state cannot silently default to confirmed-none", () => {
  const rows = [line("2026-11-10", "13:00:00", "DECHG", "P1")];
  assert.equal(run(rows).reception.status, "candidate-unverified-client-scope");
  assert.equal(run(rows, { clientExclusionState: "confirmed-none" }).reception.status,
    "candidate-confirmed-no-client-exclusions");
  assert.throws(() => run(rows, { clientExclusionState: "active" }), /client facts/i);
});

test("score 2–6 KPI: missing values and PDF remain unavailable; thresholds are strict", () => {
  const ids = ["passRate", "loadingPercent", "unloadingPercent", "possessionPercent",
    "arrivalPunctuality", "departurePunctuality"];
  const snapshot = { match: { date: "2026-11-10" }, agency: { code: "058" },
    operationalScore: { indicators: { passRate: null, loadingPercent: 75,
      unloadingPercent: 50, possessionPercent: null } } };
  for (let count = 2; count <= 6; count++) {
    const rules = { version: 1, indicators: ids.slice(0, count)
      .map(id => ({ id, targetPercent: null, goalsFor: 1, goalsAgainst: 1 })) };
    const result = evaluateScoreRules(snapshot, rules, 50);
    assert.equal(result.status, "unavailable");
    assert.equal(result.goalsFor, null);
    assert.equal(result.goalsAgainst, null);
    assert.deepEqual(result.indicators.map(item => item.source),
      ids.slice(0, count).map(id => ids.indexOf(id) < 4 ? "Excel" : "106J"));
    if (count >= 3) assert.equal(result.indicators[2].reached, false); // equality does not score
  }
  const validTwo = evaluateScoreRules(snapshot, { version: 1, indicators: ids.slice(1, 3)
    .map(id => ({ id, targetPercent: null, goalsFor: 1, goalsAgainst: 1 })) }, 50);
  assert.deepEqual([validTwo.status, validTwo.goalsFor, validTwo.goalsAgainst], ["available", 1, 1]);
});
