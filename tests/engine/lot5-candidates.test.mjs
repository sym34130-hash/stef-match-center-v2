import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import * as XLSX from "xlsx";
import { buildLot5Candidates } from "../../server/ah/metrics.mjs";

const config = JSON.parse(fs.readFileSync(new URL("../../config/operational-profiles.json", import.meta.url))).qfc058;
const flexible = () => ({ ...structuredClone(config), operatorMinimumOperations: 1,
  operatorMinimumDurationSeconds: 1, operatorAggregationScope: "operational-day" });
const serial = (day, time) => (Date.parse(`${day}T${time}Z`) - Date.UTC(1899, 11, 30)) / 86400000;
const row = (day, time, type, position, travel = "X1", segment = "EX") =>
  ["A", serial(day, time), type, position, travel, "058", segment, ""];
const workbook = rows => {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([
    ["Opérateur", "Date/Heure de début d'opération", "Type d'opération", "N° Position",
      "Code Voyage", "Agence Segment", "Type Segment", "Température saisie"], ...rows]), "Données");
  return XLSX.write(book, { type: "buffer", bookType: "xlsx" });
};
const run = (rows, extra = {}, c = flexible()) => buildLot5Candidates(workbook(rows), c,
  { loadingTargetSeconds: 165, unloadingTargetSeconds: 60, zonageMinutes: 30, ...extra });

test("réception : 14/15/16 lignes, AQ et seuil exact", () => {
  const rows = [];
  for (const [code, count] of [["A14", 14], ["B15", 15], ["C16", 16]])
    rows.push(...Array.from({ length: count }, (_, i) => row("2026-11-10",
      i === count - 1 ? "13:15:00" : "13:00:00", "DECHG", `${code}-${i}`, code)));
  rows.push(...Array.from({ length: 16 }, (_, i) => row("2026-11-10",
    i === 15 ? "13:15:00" : "13:00:00", "DECHG", `AQ-${i}`, "QUAY", "AQ")));
  const result = run(rows);
  assert.equal(result.reception.eligible, 2);
  assert.equal(result.reception.won, 2); // 900/15=60 and 900/16<60
  assert.equal(result.reception.excludedQuayRows, 16);
  assert.equal(result.reception.travels.find(item => item.travelCode === "A14").eligible, false);
  assert.equal(result.reception.travels.find(item => item.travelCode === "B15").distinctPositions, 15);
  const stricter = run(rows, { unloadingTargetSeconds: 55 });
  assert.equal(stricter.reception.eligible, 2);
  assert.equal(stricter.reception.won, 0);
  assert.deepEqual([stricter.base.loading.targeted, stricter.base.loading.offTarget],
    [result.base.loading.targeted, result.base.loading.offTarget]);
});

test("réception : code répété deux journées séparé ; exclusions indépendantes du chargement", () => {
  const rows = [];
  for (const day of ["2026-11-10", "2026-11-11"])
    rows.push(...Array.from({ length: 15 }, (_, i) => row(day, i === 14 ? "13:14:00" : "13:00:00",
      "DECHG", `P${i}`, "X1")));
  const plain = run(rows);
  assert.equal(plain.reception.eligible, 2);
  assert.notEqual(plain.reception.travels[0].operationalDate, plain.reception.travels[1].operationalDate);
  assert.equal(run(rows, { loadingExcludedTravelCodes: ["X1"] }).reception.eligible, 2);
  assert.equal(run(rows, { receptionExcludedTravelCodes: ["X1"] }).reception.eligible, 0);
  assert.equal(run(rows, { globalExcludedTravelCodes: ["X1"] }).reception.eligible, 0);
});

test("possession : zonage antérieur ignoré, plusieurs zonages et sans zonage", () => {
  const rows = [row("2026-11-10", "13:00:00", "ZONAGE", "P1"),
    row("2026-11-10", "13:01:00", "DECHG", "P1"),
    row("2026-11-10", "13:02:00", "DECHG", "P2"),
    row("2026-11-10", "13:03:00", "ZONAGE", "P1"),
    row("2026-11-10", "13:04:00", "ZONAGE", "P1"),
    row("2026-11-10", "13:05:00", "DECHG", "P3")];
  const result = run(rows);
  assert.equal(result.possession.received, 3);
  assert.equal(result.possession.zoned, 1);
  assert.equal(result.possession.percent, 33.3);
  assert.equal(result.possession.details.find(item => item.position === "P1").zonageAt,
    serial("2026-11-10", "13:03:00"));
});

test("possession : voyages contradictoires ou position recyclée entre journées bloquent le taux", () => {
  const contradictory = run([row("2026-11-10", "13:00:00", "DECHG", "P1", "X1"),
    row("2026-11-10", "13:01:00", "DECHG", "P1", "X2"),
    row("2026-11-10", "13:02:00", "ZONAGE", "P1", "X1")]);
  assert.equal(contradictory.possession.percent, null);
  assert.equal(contradictory.possession.ambiguous, 1);
  const crossConfig = flexible(); crossConfig.operatorAggregationScope = "whole-import";
  const crossDay = run([row("2026-11-10", "13:00:00", "DECHG", "P1"),
    row("2026-11-11", "13:01:00", "ZONAGE", "P1")], {}, crossConfig);
  assert.equal(crossDay.possession.percent, null);
  assert.deepEqual(crossDay.possession.crossDayPositions, ["P1"]);
});
