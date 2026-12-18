import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";


import * as XLSX from "xlsx";
import {headers, pilotRows, pilotWorkbook} from "../tests/fixtures/pilot-workbook.mjs";
import { buildSnapshotFromWorkbook } from "../server/ah-engine.mjs";
import { pdfAssociation, canUsePdfIndicators, normalizedAgencyId } from "../server/source-provenance.mjs";

const reference = pilotWorkbook();

function importSheets(sheets, params = {}) {
  const book = XLSX.utils.book_new();
  for (const [name, rows] of sheets) XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), name);
  return buildSnapshotFromWorkbook(XLSX.write(book, { type: "buffer", bookType: "xlsx" }), "test.xlsx", "058", params);
}

test("l’onglet est reconnu par ses en-têtes et le snapshot métier ne dépend jamais de son nom", () => {
  const full = [headers, ...pilotRows()];
  const short = full.map(row => row.slice(0, 7));
  const legacy = short.map((row, i) => [...row, i ? "x" : "Filtre opérateur"]);
  for (const data of [full, short, legacy]) {
    const ref = importSheets([["Données", data]]).snapshot;
    for (const sheets of [
      [["Page1", data]],
      [["Synthèse", [["Total"]]], ["Quai 17 décembre", data]],
      [["Données", [["Récapitulatif"]]], ["EXTRACTION", data]],
    ]) {
      const actual = importSheets(sheets);
      assert.equal(actual.ok, true, actual.error?.message);
      // Only upload metadata changes when the workbook is repackaged.
      actual.snapshot.importedAt = ref.importedAt;
      actual.snapshot.candidate.calculationSourceDigest = ref.candidate.calculationSourceDigest;
      assert.deepEqual(actual.snapshot, ref);
    }
  }
});

test("aucun mélange entre onglets et aucun choix arbitraire entre deux extractions", () => {
  const source = [headers, ...pilotRows()];
  const other = [headers, ...pilotRows("058", {date: "2026-11-11"})];
  const ambiguous = importSheets([["Lundi", source], ["Mardi", other]]);
  assert.equal(ambiguous.ok, false);
  assert.match(ambiguous.error.message, /plusieurs onglets/i);
  const selected = importSheets([["Archive", other], ["Données", source]]);
  assert.equal(selected.snapshot.match.date, "2026-11-10");
  assert.equal(selected.snapshot.summary.sourceRows, source.length - 1);
});

test("un nom libre ne contourne ni la structure des colonnes ni les contrôles d’intégrité", () => {
  for (const i of [0, 3, 5, 7]) {
    const invalid = [...headers];
    invalid[i] = "Autre champ";
    const result = importSheets([["Page1", [invalid, ...pilotRows()]]]);
    assert.equal(result.ok, false);
    assert.match(result.error.message, /en-têtes/i);
  }
  const rows = pilotRows();
  assert.match(importSheets([["Table 1", [headers, ...rows, rows[0]]]]).error.message, /doublon exact/i);
  assert.match(importSheets([["Table 1", [headers, ...rows, ...pilotRows("058", {date:"2026-11-11"})]]]).error.message, /plusieurs services/i);
});

test("contrat V2 : A:H suffit et les feuilles/TCD auxiliaires ne pilotent aucun KPI", () => {
  const before = buildSnapshotFromWorkbook(reference, "reference.xlsx", "058");
  assert.equal(before.ok, true);
  assert.equal(before.snapshot.validation.importReadiness.status, "complete");
  const book = XLSX.read(reference);
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["FAUX TCD",999999]]), "TCD PPT");
  const pivotBytes = XLSX.write(book, {type:"buffer",bookType:"xlsx"});
  const withPivot = buildSnapshotFromWorkbook(pivotBytes, "reference.xlsx", "058");
  assert.equal(withPivot.ok,true);
  // A changed physical workbook invalidates reuse even when its business content is identical.
  const hash = buffer => createHash("sha256").update(buffer).digest("hex");
  assert.equal(before.snapshot.candidate.calculationSourceDigest, hash(reference));
  assert.equal(withPivot.snapshot.candidate.calculationSourceDigest, hash(pivotBytes));
  assert.notEqual(hash(reference), hash(pivotBytes));
  withPivot.snapshot.candidate.calculationSourceDigest = before.snapshot.candidate.calculationSourceDigest;
  withPivot.snapshot.importedAt = before.snapshot.importedAt;
  assert.deepEqual(withPivot.snapshot,before.snapshot);
  assert.deepEqual(before.snapshot.operationalScore.indicators,{passRate:50,loadingPercent:100,unloadingPercent:66.7,possessionPercent:66.7});
});

test("contrat Excel : fichier totalement invalide", () => {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([["Sans données"]]), "Vide");
  assert.equal(buildSnapshotFromWorkbook(XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }), "invalide.xlsx", "058").ok, false);
});

test("106J: code agence avec zeros initiaux normalisé, dates différentes toujours acceptées", () => {
  const snapshot = { agency: { code: "058" }, match: { firstOperation: "2026-09-09T13:00:00Z", lastOperation: "2026-09-09T22:30:00Z" } };
  const same = pdfAssociation({ agencyCode: "0058", referenceDate: "11 septembre 2026" }, snapshot);
  assert.equal(normalizedAgencyId("0058"), normalizedAgencyId("058"));
  assert.equal(same.status, "mismatched");
  assert.equal(canUsePdfIndicators(same), true, "Different dates are allowed within the same agency");
  const other = pdfAssociation({ agencyCode: "0059", referenceDate: "11 septembre 2026" }, snapshot);
  assert.equal(other.status, "mismatched-agency");
  assert.equal(canUsePdfIndicators(other), true, "An operator-imported 106J may originate elsewhere with explicit source attribution");
});
