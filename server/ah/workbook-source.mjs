import {createHash} from 'node:crypto';
import * as XLSX from 'xlsx';
import {measurePhase} from './performance.mjs';
// A weak key cannot retain an upload. Both consumers only read this workbook.
const workbooks = new WeakMap();
export function operationalWorkbook(buffer) {
  const digest=createHash('sha256').update(buffer).digest('hex');
  const cached=workbooks.get(buffer);
  if(cached?.digest===digest)return cached.source;
  const index = measurePhase('excel-directory', () => XLSX.read(buffer, {type: 'buffer', bookSheets: true}));
  const normalize = value => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
  const name = index.SheetNames.find(name => normalize(name) === 'donnees');
  if (!name) throw new Error('Données absent');
  const book = measurePhase('excel-decode', () => XLSX.read(buffer, {type: 'buffer', dense: true, cellDates: false, cellFormula: false, cellText: false, cellHTML: false, sheets: name}));
  const source = {book, name}; workbooks.set(buffer, {digest,source}); return source;
}
