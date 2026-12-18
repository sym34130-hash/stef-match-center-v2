import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";


import * as XLSX from "xlsx";
import {pilotWorkbook} from "../tests/fixtures/pilot-workbook.mjs";
import { buildSnapshotFromWorkbook } from "../server/ah-engine.mjs";
import { pdfAssociation, canUsePdfIndicators, normalizedAgencyId } from "../server/source-provenance.mjs";

const reference = pilotWorkbook();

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
