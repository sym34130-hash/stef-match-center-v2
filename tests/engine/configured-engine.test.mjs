import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import * as XLSX from "xlsx";
import { buildConfiguredAh, validateBusinessConfig } from "../../server/ah/source-engine.mjs";

const configs = JSON.parse(fs.readFileSync(new URL("../../config/operational-profiles.json", import.meta.url), "utf8"));
const config = () => structuredClone(configs.qfc058);
const headers = ["Opérateur", "Date/Heure de début d'opération", "Type d'opération", "N° Position",
  "Code Voyage", "Agence Segment", "Type Segment", "Température saisie"];
const serial = (day, time) => (Date.parse(`${day}T${time}Z`) - Date.UTC(1899, 11, 30)) / 86400000;
const line = (time, operation, position, travel = "X001", operator = "A", segment = "EX", day = "2026-11-10") =>
  [operator, serial(day, time), operation, position, travel, "058", segment, ""];
const workbook = (rows, header = headers, extra = false) => {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([extra ? [...header, "Filtre opérateur"] : header,
    ...rows.map(row => extra ? [...row, "x"] : row)]), "Données");
  if (extra) XLSX.utils.book_append_sheet(book,
    XLSX.utils.aoa_to_sheet([["Code Voyage", "TC/poz"], ["X001", 999]]), "TCD PPT");
  return XLSX.write(book, { type: "buffer", bookType: "xlsx" });
};
const flexible = () => {
  const c = config(); c.operatorMinimumOperations = 1; c.operatorMinimumDurationSeconds = 1;
  return c;
};

test("contrat versionné : fenêtres, provenance, profil et seuils obligatoires", () => {
  assert.throws(() => validateBusinessConfig({ ...config(), operatorReferenceWindow: undefined }), /fenêtre explicite/);
  assert.throws(() => validateBusinessConfig({ ...config(), revision: 0 }), /révision/);
  assert.throws(() => validateBusinessConfig({ ...config(), operatorMinimumOperations: 0 }), /entier positif/);
  assert.throws(() => validateBusinessConfig({ ...config(), sourceProfile: "autre" }), /Profil source/);
  assert.throws(() => validateBusinessConfig({ ...config(), approval: { status: "approved" } }), /statut expérimental/);
  assert.throws(() => validateBusinessConfig({ ...config(), analysisWindow: { kind: "all-import" } }), /Plage d'analyse/);
});

test("I:U et les autres feuilles ne peuvent pas piloter le moteur configuré", () => {
  const rows = [line("13:00:00", "CHG", "P1"), line("16:00:00", "CHG", "P2")];
  const plain = buildConfiguredAh(workbook(rows), flexible(), { loadingTargetSeconds: 165 });
  const decorated = buildConfiguredAh(workbook(rows, headers, true), flexible(), { loadingTargetSeconds: 165 });
  assert.deepEqual(decorated.qualified, plain.qualified);
  assert.deepEqual(decorated.loading, plain.loading);
  assert.equal(decorated.official.yellowCards, null);
});

test("opérateur : 70 opérations et 3 h exactes sont retenus ; 69 sont rejetées", () => {
  const rows = Array.from({ length: 70 }, (_, index) => line(index === 69 ? "16:00:00" : "13:00:00",
    "CHG", `P${index}`, "XA", "A"));
  rows.push(...Array.from({ length: 69 }, (_, index) => line(index === 68 ? "16:00:00" : "13:00:00",
    "CHG", `Q${index}`, "XB", "B")));
  const result = buildConfiguredAh(workbook(rows), config(), { loadingTargetSeconds: 165 });
  assert.equal(result.qualified.filter(row => row.operator === "A" && row.retained).length, 70);
  assert.equal(result.qualified.filter(row => row.operator === "B" && row.retained).length, 0);
});

test("DECHG : même première minute retenue, minute suivante écartée", () => {
  const rows = [line("13:00:05", "DECHG", "P1"), line("13:00:59", "DECHG", "P1"),
    line("13:01:00", "DECHG", "P1")];
  const result = buildConfiguredAh(workbook(rows), flexible(), { loadingTargetSeconds: 165 });
  assert.deepEqual(result.qualified.map(row => row.retained), [true, true, false]);
  assert.equal(result.qualified[2].reason, "reception-not-first-minute");
});

test("chargement : nombre de lignes, seuil exact, segment vide et exclusions", () => {
  const rows = Array.from({ length: 15 }, (_, i) => line(i === 14 ? "13:14:00" : "13:00:00",
    "CHG", `P${i % 2}`, "X001"));
  rows.push(line("13:30:00", "CHG", "P99", "X001", "A", ""));
  const result = buildConfiguredAh(workbook(rows), flexible(), { loadingTargetSeconds: 56 });
  assert.equal(result.loading.travels[0].positionRows, 15);
  assert.equal(result.loading.travels[0].distinctPositions, 2);
  assert.equal(result.loading.travels[0].roundedSecondsPerPosition, 56);
  assert.equal(result.loading.targeted, 1);
  assert.equal(buildConfiguredAh(workbook(rows), flexible(), { loadingTargetSeconds: 55 }).loading.offTarget, 1);
  assert.equal(buildConfiguredAh(workbook(rows), flexible(), { loadingTargetSeconds: 56,
    globalExcludedTravelCodes: ["X001"] }).loading.eligible, 0);
  assert.equal(buildConfiguredAh(workbook(rows), flexible(), { loadingTargetSeconds: 56,
    loadingExcludedTravelCodes: ["X001"] }).loading.eligible, 0);
});

test("fenêtres de référence et d'analyse restent indépendantes, y compris minuit", () => {
  const c = flexible(); c.operatorReferenceWindow = { kind: "clock", start: "22:00", endExclusive: "06:00" };
  c.loadingReferenceWindow = { kind: "clock", start: "22:00", endExclusive: "06:00" };
  c.analysisWindow = { kind: "clock", start: "21:30", endExclusive: "06:31" };
  const rows = Array.from({ length: 15 }, (_, i) => line(i === 14 ? "00:15:00" : "23:55:00",
    "CHG", `P${i}`, "X001", "A", "LI", i === 14 ? "2026-11-11" : "2026-11-10"));
  rows.unshift(line("21:45:00", "CHG", "EARLY", "X001", "A", "LI"));
  const result = buildConfiguredAh(workbook(rows), c, { loadingTargetSeconds: 165 });
  assert.equal(result.selected.rows, 16);
  assert.equal(result.loading.travels[0].positionRows, 15);
});

test("codes manquants et profil ancien : pas de voyage fictif ni température inférée", () => {
  const rows = [line("13:00:00", "CHG", "P1", ""), line("16:00:00", "CHG", "P2", "")];
  assert.equal(buildConfiguredAh(workbook(rows), flexible(), { loadingTargetSeconds: 165 }).loading.travels.length, 0);
  const old = structuredClone(configs.agen058old);
  const legacyHeader = [...headers.slice(0, 7), "Filtre opérateur"];
  const oldResult = buildConfiguredAh(workbook(rows.map(row => [...row.slice(0, 7), "x"]), legacyHeader), old,
    { loadingTargetSeconds: 165 });
  assert.equal(oldResult.qualified[0].temperature, null);
  assert.throws(() => buildConfiguredAh(workbook(rows, legacyHeader), config(), { loadingTargetSeconds: 165 }), /Profil A:H/);
});

test("heure d'hiver ambiguë et position réutilisée : signaler, ne pas publier de KPI", () => {
  const ambiguous = line("02:30:00", "DECHG", "P1", "X001", "A", "EX", "2026-10-25");
  const r = buildConfiguredAh(workbook([ambiguous]), flexible(), { loadingTargetSeconds: 165 });
  assert.equal(r.invalid[0].reason, "ambiguous");
  assert.equal(r.official.loadingPercent, null);
  const reused = [line("13:00:00", "DECHG", "P1", "X001"),
    line("13:01:00", "DECHG", "P1", "X002", "A", "EX", "2026-11-11")];
  const separate = buildConfiguredAh(workbook(reused), flexible(), { loadingTargetSeconds: 165 });
  assert.deepEqual(separate.unknowns.positionsWithMultipleReceptionTravels, []);
});
