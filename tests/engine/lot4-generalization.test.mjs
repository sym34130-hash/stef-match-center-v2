import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import * as XLSX from "xlsx";
import { buildConfiguredAh, validateBusinessConfig } from "../../server/ah/source-engine.mjs";
import { LocalAdmin, validateLocalConfig } from "./support/local-admin.mjs";

const reference = JSON.parse(fs.readFileSync(new URL("../../config/operational-profiles.json", import.meta.url))).qfc058;
const config = () => ({ ...structuredClone(reference), operatorMinimumOperations: 1,
  operatorMinimumDurationSeconds: 1, operatorAggregationScope: "operational-day" });
const serial = (day, time) => (Date.parse(`${day}T${time}Z`) - Date.UTC(1899, 11, 30)) / 86400000;
const row = (day, time, operation, position, travel = "X001", operator = "A", segment = "EX") =>
  [operator, serial(day, time), operation, position, travel, "058", segment, ""];
const workbook = (rows, old = false) => {
  const book = XLSX.utils.book_new();
  const header = ["Opérateur", "Date/Heure de début d'opération", "Type d'opération", "N° Position",
    "Code Voyage", "Agence Segment", "Type Segment", old ? "Filtre opérateur" : "Température saisie"];
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([header, ...rows]), "Données");
  return XLSX.write(book, { type: "buffer", bookType: "xlsx" });
};
const adminConfig = () => ({ ...config(), configurationId: "lot4-test-058", approval: { status: "draft" },
  effectiveFrom: "2026-11-01", effectiveTo: "2026-11-30", createdAt: "2026-11-19T12:00:00Z",
  createdBy: "local-test", justification: "Validation locale uniquement", leagueRulesReference: "existing-leagues-v1",
  loadingTargetSeconds: 165, exclusionsConfirmed: true, globalExcludedTravelCodes: [],
  loadingExcludedTravelCodes: [] });

test("plusieurs nuits : même code voyage séparé par date opérationnelle", () => {
  const rows = [];
  for (const day of ["2026-11-10", "2026-11-11"]) {
    rows.push(...Array.from({ length: 15 }, (_, index) => row(day, index === 14 ? "14:00:00" : "13:00:00",
      "CHG", `P${index}`, "X001")));
  }
  const result = buildConfiguredAh(workbook(rows), config(), { loadingTargetSeconds: 240 });
  assert.equal(result.loading.travels.length, 2);
  assert.deepEqual(result.loading.travels.map(travel => travel.positionRows), [15, 15]);
  assert.notEqual(result.loading.travels[0].operationalDate, result.loading.travels[1].operationalDate);
  assert.equal(result.loading.targeted, 2);
});

test("fenêtres courtes : opérateur qualifié sur sa référence, pas sur la plage utilisateur", () => {
  const c = config(); c.operatorMinimumOperations = 2; c.operatorMinimumDurationSeconds = 10800;
  c.analysisWindow = { kind: "clock", start: "16:00", endExclusive: "16:10" };
  const result = buildConfiguredAh(workbook([row("2026-11-10", "13:00:00", "CHG", "P1"),
    row("2026-11-10", "16:00:00", "CHG", "P2")]), c, { loadingTargetSeconds: 165 });
  assert.equal(result.selected.rows, 1);
  assert.deepEqual(result.qualified.map(item => item.retained), [true, true]);
});

test("opérateur absent de la référence : refus explicite, pas de qualification implicite", () => {
  const c = config(); c.operatorReferenceWindow = { kind: "clock", start: "22:00", endExclusive: "23:00" };
  const result = buildConfiguredAh(workbook([row("2026-11-10", "13:00:00", "CHG", "P1")]), c,
    { loadingTargetSeconds: 165 });
  assert.equal(result.qualified[0].reason, "operator-reference-missing");
  assert.equal(result.selected.rows, 0);
  assert.deepEqual(result.unknowns.selectedWithoutOperatorReference, [2]);
});

test("chargement 14/15/16 lignes, segment vide et exclusions CHG", () => {
  const rows = [];
  for (const [code, n] of [["A14", 14], ["B15", 15], ["C16", 16]])
    rows.push(...Array.from({ length: n }, (_, index) => row("2026-11-10",
      index === n - 1 ? "13:10:00" : "13:00:00", "CHG", `P${index}`, code)));
  rows.push(row("2026-11-10", "13:11:00", "CHG", "PX", "B15", "A", ""));
  const result = buildConfiguredAh(workbook(rows), config(), { loadingTargetSeconds: 45,
    loadingExcludedTravelCodes: ["C16"] });
  assert.deepEqual(result.loading.travels.map(t => [t.travelCode, t.positionRows]),
    [["A14", 14], ["B15", 15], ["C16", 16]]);
  assert.equal(result.loading.eligible, 1);
  assert.equal(result.loading.targeted, 1);
  assert.equal(result.loading.travels.find(t => t.travelCode === "B15").roundedSecondsPerPosition, 40);
});

test("position de réception ambiguë : résultat signalé, KPI officiel indisponible", () => {
  const result = buildConfiguredAh(workbook([row("2026-11-10", "13:00:00", "DECHG", "P1", "X1"),
    row("2026-11-10", "13:00:05", "DECHG", "P1", "X2")]), config(), { loadingTargetSeconds: 165 });
  assert.deepEqual(result.unknowns.positionsWithMultipleReceptionTravels, ["P1"]);
  assert.equal(result.official.unloadingPercent, null);
});

test("ancien H, DST et configuration incompatible ne deviennent pas des faits inventés", () => {
  const c = config(); c.sourceProfile = "legacy-filter-h-v0";
  const result = buildConfiguredAh(workbook([row("2026-11-10", "13:00:00", "CHG", "P1")], true), c,
    { loadingTargetSeconds: 165 });
  assert.equal(result.qualified[0].temperature, null);
  const ambiguous = buildConfiguredAh(workbook([row("2026-10-25", "02:30:00", "CHG", "P1")]), config(),
    { loadingTargetSeconds: 165 });
  assert.equal(ambiguous.invalid[0].reason, "ambiguous");
  assert.equal(ambiguous.official.loadingPercent, null);
});

test("administration locale : brouillon, prévisualisation, révision immuable, export/réimport", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "stef-ah-lot4-"));
  try {
    const admin = new LocalAdmin(directory), draft = adminConfig();
    assert.ok(admin.save(draft).startsWith(directory));
    assert.throws(() => admin.save(draft), /immuable/);
    const preview = admin.preview(draft, workbook([row("2026-11-10", "13:00:00", "CHG", "P1")]));
    assert.equal(preview.status, "experimental-only");
    assert.equal(preview.official.loadingPercent, null);
    const comparison = admin.compare(draft, workbook([row("2026-11-10", "13:00:00", "CHG", "P1")]),
      { provenance: "test fixture", lines: [{ sourceRow: 2, retained: false, reason: "operator-threshold" }], travels: [] });
    assert.equal(comparison.comparedLines, 1);
    assert.equal(comparison.lineDifferences.length, 0);
    const revised = admin.revise(draft.configurationId, 1, { loadingTargetSeconds: 150 }, "local-test");
    assert.equal(revised.revision, 2);
    assert.equal(admin.get(draft.configurationId, 1).loadingTargetSeconds, 165);
    const validated = admin.transition(draft.configurationId, 2, "validated-local", "local-reviewer", "Vérifié localement");
    assert.equal(validated.revision, 3);
    const output = path.join(directory, "export.json"); admin.export(draft.configurationId, 3, output);
    const other = new LocalAdmin(fs.mkdtempSync(path.join(os.tmpdir(), "stef-ah-lot4-import-")));
    other.import(output);
    assert.equal(other.get(draft.configurationId, 3).approval.status, "validated-local");
    fs.rmSync(other.directory, { recursive: true, force: true });
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test("administration locale : période chevauchante, source absente et champs obligatoires", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "stef-ah-lot4-"));
  try {
    const admin = new LocalAdmin(directory), first = adminConfig();
    first.approval.status = "validated-local"; admin.save(first);
    const second = { ...adminConfig(), configurationId: "lot4-test-other", approval: { status: "validated-local" } };
    assert.throws(() => admin.save(second), /chevauchantes/);
    assert.throws(() => admin.preview(first, Buffer.from("not an Excel")), /Données absent|Unsupported|invalid/i);
    assert.throws(() => admin.preview(first, workbook([row("2026-12-10", "13:00:00", "CHG", "P1")])),
      /hors période/);
    assert.throws(() => validateLocalConfig({ ...first, effectiveTo: "2026-02-30" }), /Période/);
    assert.throws(() => validateLocalConfig({ ...first, exclusionsConfirmed: false }), /Exclusions/);
    assert.throws(() => validateBusinessConfig({ ...first, operatorAggregationScope: undefined }), /Portée/);
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test("CLI hors ligne : création, liste et prévisualisation depuis des fichiers locaux", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "stef-ah-lot4-cli-"));
  try {
    const configPath = path.join(directory, "draft.json"), workbookPath = path.join(directory, "source.xlsx");
    fs.writeFileSync(configPath, JSON.stringify(adminConfig()));
    fs.writeFileSync(workbookPath, workbook([row("2026-11-10", "13:00:00", "CHG", "P1")]));
    const script = new URL("./support/local-admin-cli.mjs", import.meta.url).pathname;
    const run = (...args) => JSON.parse(execFileSync(process.execPath, [script, directory, ...args],
      { encoding: "utf8" }));
    run("create", configPath);
    assert.equal(run("list")[0].status, "draft");
    assert.equal(run("preview", "lot4-test-058", "1", workbookPath).status, "experimental-only");
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});
