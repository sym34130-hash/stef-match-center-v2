import {pilotRows, rawWorkbook} from './pilot-workbook.mjs';

// Full, qualified operations, not formatted blank Excel rows. All identities are fictional.
export const benchmarkSizes = {small: 1, daily: 40, large: 80, maximum: 140};
export function benchmarkWorkbook(groups, agency = '058', date = '2026-11-10') {
  const rows = [];
  for (let group = 0; group < groups; group++) {
    const prefix = 'S' + String(group).padStart(3, '0') + '-';
    for (const original of pilotRows(agency, {date})) {
      const row = [...original];
      row[0] = 'OPERATEUR FICTIF ' + group;
      row[3] = prefix + row[3];
      row[4] = prefix + row[4];
      rows.push(row);
    }
  }
  return rawWorkbook(rows.sort((a,b) => a[1] - b[1]));
}
