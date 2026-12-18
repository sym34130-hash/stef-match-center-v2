import {createHash} from 'node:crypto';
import * as XLSX from 'xlsx';
import {measurePhase} from './performance.mjs';

const SOURCE_HEADERS = ["Opérateur", "Date/Heure de début d'opération", "Type d'opération",
  "N° Position", "Code Voyage", "Agence Segment", "Type Segment"];
const SOURCE_PROFILES = new Map([
  ["temperature-h-v1", "Température saisie"],
  ["legacy-filter-h-v0", "Filtre opérateur"],
]);
const normalize = value => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .replace(/[’']/g, " ").replace(/[^a-zA-Z0-9]+/g, " ").trim().toLowerCase().replace(/\s+/g, " ");
const readOptions = {type: 'buffer', dense: true, cellDates: false, cellFormula: false, cellText: false, cellHTML: false};

export const isSourceProfile = profile => SOURCE_PROFILES.has(profile);

// Use the very same ordered header contract for selection and for parsing.
function sheetProfile(sheet) {
  const headers = sheet?.["!data"]?.[0];
  if (!headers || !SOURCE_HEADERS.every((header, i) => normalize(headers[i]?.v) === normalize(header))) return null;
  const h = String(headers[7]?.v ?? "").trim();
  if (!h) return "legacy-filter-h-v0";
  for (const [profile, label] of SOURCE_PROFILES) if (normalize(h) === normalize(label)) return profile;
  return null;
}

function selectSheet(buffer, names) {
  if (names.length === 1) return names[0];
  // Only inspect row 1 of auxiliary sheets. Never combine two extracts.
  const headers = measurePhase('excel-headers', () => XLSX.read(buffer, {...readOptions, sheetRows: 1}));
  const matches = names.filter(name => sheetProfile(headers.Sheets[name]));
  if (matches.includes("Données")) return "Données";
  if (matches.length > 1) {
    throw new Error("Plusieurs onglets contiennent les colonnes attendues. Nomme l’onglet du match « Données » ou importe une copie avec une seule extraction.");
  }
  return matches[0];
}

// A weak key cannot retain an upload. Both consumers only read this workbook.
const workbooks = new WeakMap();
export function operationalWorkbook(buffer) {
  const digest=createHash('sha256').update(buffer).digest('hex');
  const cached=workbooks.get(buffer);
  if(cached?.digest===digest)return cached.source;
  const index = measurePhase('excel-directory', () => XLSX.read(buffer, {type: 'buffer', bookSheets: true}));
  const name = selectSheet(buffer, index.SheetNames);
  const book = name && measurePhase('excel-decode', () => XLSX.read(buffer, {...readOptions, sheets: name}));
  const sourceProfile = book && sheetProfile(book.Sheets[name]);
  if (!sourceProfile) throw new Error("En-têtes absents ou invalides. Vérifie la première ligne et l’ordre des colonnes A à H (A à G pour les anciens fichiers).");
  const source = {book, name, sourceProfile};
  workbooks.set(buffer, {digest,source});
  return source;
}
