import test from "node:test";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { buildAhExperiment, inspectAhContract } from "../server/local-excel-ah.mjs";

const headers = ["Opérateur", "Date/Heure de début d'opération", "Type d'opération",
  "N° Position", "Code Voyage", "Agence Segment", "Type Segment", "Température saisie"];
const serial = (day, time) => (Date.parse(`${day}T${time}Z`) - Date.UTC(1899, 11, 30)) / 86400000;
const workbook = (rows, head = headers) => {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([head, ...rows]), "Données");
  return XLSX.write(book, { type: "buffer", bookType: "xlsx" });
};
const row = (time, type, position, voyage = "X001", operator = "TEST") =>
  [operator, serial("2026-11-10", time), type, position, voyage, "058", "EX", ""];

test("A:H strict: eight source columns only, reordered or old H rejected", () => {
  assert.equal(inspectAhContract(workbook([row("13:00:00", "CHG", "P1")])).ok, true);
  assert.equal(inspectAhContract(workbook([row("13:00:00", "CHG", "P1")],
    [...headers.slice(0, 7), "Filtre opérateur"])).ok, false);
  const swapped = [...headers]; [swapped[3], swapped[4]] = [swapped[4], swapped[3]];
  assert.equal(inspectAhContract(workbook([row("13:00:00", "CHG", "P1")], swapped)).ok, false);
});

test("Source rows, blanks, duplicates and missing code never create fictitious voyages", () => {
  const buffer = workbook([row("13:00:00", "CHG", "P1"), row("13:00:00", "CHG", "P1"),
    row("13:30:00", "CHG", "P2", ""), ["", "", "", "", "", "", "", ""]]);
  const result = buildAhExperiment(buffer);
  assert.equal(result.source.sourceRows, 3);
  assert.equal(result.selected.rows, 3);
  assert.equal(result.selected.positions, 2);
  assert.equal(result.selected.travels, 1);
  assert.equal(result.official.passRate, null);
  assert.equal(result.official.yellowCards, null);
});

test("Reception chronology retains 15-row threshold, positive duration and exclusions", () => {
  const rows = Array.from({ length: 15 }, (_, i) => row(`13:${String(i).padStart(2, "0")}:00`, "DECHG", `P${i}`, "X15"));
  rows.push(...Array.from({ length: 14 }, (_, i) => row(`14:${String(i).padStart(2, "0")}:00`, "DECHG", `Q${i}`, "X14")));
  rows.push(...Array.from({ length: 15 }, (_, i) => row("15:00:00", "DECHG", `Z${i}`, "ZERO")));
  const buffer = workbook(rows);
  const result = buildAhExperiment(buffer, { start: "13:00", end: "15:30" });
  assert.deepEqual(result.candidate.unloadingCandidate.travels.map(trip => trip.travelCode), ["X15"]);
  const excluded = buildAhExperiment(buffer, { start: "13:00", end: "15:30", excludedTravelCodes: ["X15"] });
  assert.equal(excluded.candidate.unloadingCandidate.total, 0);
});

test("Paris night range includes both sides of midnight without relying on host timezone", () => {
  const buffer = workbook([row("22:00:00", "CHG", "A"), row("23:30:00", "CHG", "B"),
    ["TEST", serial("2026-11-11", "00:30:00"), "CHG", "C", "X001", "058", "EX", ""],
    ["TEST", serial("2026-11-11", "06:00:00"), "CHG", "D", "X001", "058", "EX", ""]]);
  const result = buildAhExperiment(buffer, { start: "23:00", end: "06:00" });
  assert.equal(result.selected.rows, 3);
});

test("Ambiguous winter clock is signalled, never guessed", () => {
  const ambiguous = workbook([["TEST", serial("2026-10-25", "02:30:00"), "DECHG", "P1", "X001", "058", "EX", ""]]);
  const result = buildAhExperiment(ambiguous);
  assert.equal(result.source.ambiguousRows, 1);
  assert.equal(result.source.validRows, 0);
  assert.equal(result.official.score, null);
});

test("Temperature cell alone never becomes a yellow card", () => {
  const warm = row("13:00:00", "DECHG", "P1"); warm[7] = 25;
  const result = buildAhExperiment(workbook([warm]));
  assert.equal(result.official.yellowCards, null);
});

test("Extra sheets and calculated columns cannot change the A:H experiment", () => {
  const rows = [row("13:00:00", "DECHG", "P1"), row("13:15:00", "ZONAGE", "P1")];
  const pure = buildAhExperiment(workbook(rows));
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([headers.concat(["Filtre opérateur", "DZ"]),
    ...rows.map((item, i) => item.concat(["x", i ? 999 : 0]))]), "Données");
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["TCD PPT", "fake score"], ["X001", 100]]), "TCD PPT");
  const decorated = buildAhExperiment(XLSX.write(book, { type: "buffer", bookType: "xlsx" }));
  assert.deepEqual(decorated.selected, pure.selected);
  assert.deepEqual(decorated.candidate.passPositionCandidate, pure.candidate.passPositionCandidate);
  assert.equal(decorated.official.loadingPercent, null);
});

test("Loading and reception exclusions remain separate candidate scopes", () => {
  const rows = Array.from({ length: 15 }, (_, i) => row(`13:${String(i).padStart(2, "0")}:00`, "DECHG", `P${i}`, "IN"));
  rows.push(...Array.from({ length: 15 }, (_, i) => row(`14:${String(i).padStart(2, "0")}:00`, "CHG", `Q${i}`, "OUT")));
  const buffer = workbook(rows);
  const result = buildAhExperiment(buffer, { start: "13:00", end: "15:00",
    receptionExclusions: { travels: [{ code: "IN" }] }, loadingExclusions: ["OUT"] });
  assert.equal(result.candidate.unloadingCandidate.total, 0);
  assert.equal(result.candidate.loadingChronologyCandidate.total, 0);
  assert.equal(result.selected.rows, 30, "Scope exclusions do not delete the generic match population");
});
