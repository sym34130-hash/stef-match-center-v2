import * as XLSX from 'xlsx';

export const headers = ['Opérateur', "Date/Heure de début d'opération", "Type d'opération",
  'N° Position', 'Code Voyage', 'Agence Segment', 'Type Segment', 'Température saisie'];
export const serial = (date, seconds = 0) => (Date.parse(date + 'T00:00:00Z') - Date.UTC(1899, 11, 30)) / 86400000 + seconds / 86400;

// Entirely synthetic. Qualification is achieved with real A:H operations,
// never by inserting a calculated operator flag, pivot or precomputed KPI.
export function pilotRows(agency = '058', { date = '2026-11-10', startHour = 13 } = {}) {
  const start = serial(date, startHour * 3600), rows = [];
  const add = (offset, type, position, travel, temperature = null) => rows.push([
    'OPERATEUR SYNTHETIQUE', start + offset / 86400, type, position, travel, agency, 'EX', temperature,
  ]);
  for (let i = 0; i < 20; i++) {
    add(i * 15, 'DECHG', 'OK-' + i, 'DECHG-OK');
    add(600 + i * 15, 'ZONAGE', 'OK-' + i, 'DECHG-OK');
    add(1200 + i * 80, 'DECHG', 'LATE-' + i, 'DECHG-LATE', i === 0 ? 0 : null);
    add(1200 + i * 80 + 2400, 'ZONAGE', 'LATE-' + i, 'DECHG-LATE');
    add(3600 + i * 15, 'DECHG', 'UNKNOWN-' + i, 'DECHG-UNKNOWN', i === 0 ? 3 : null);
    add(3600 + i * 120, 'CHG', 'LOAD-' + i, 'CHG-NORMAL');
    add(10800 + i * 20, 'CHG', 'FAST-' + i, 'CHG-FAST');
  }
  return rows.sort((a, b) => a[1] - b[1]);
}

export function rawWorkbook(rows, { temperature = true } = {}) {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([
    temperature ? headers : headers.slice(0, 7),
    ...rows.map(row => temperature ? row : row.slice(0, 7)),
  ]), 'Données');
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' });
}

export const pilotWorkbook = (agency = '058', options = {}) => rawWorkbook(pilotRows(agency, options), options);
