import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSnapshotFromWorkbook } from '../server/ah/application.mjs';
import { pilotRows, rawWorkbook, serial } from '../tests/fixtures/pilot-workbook.mjs';

const run = (rows, agency = '058', options = {}, params = {}) =>
  buildSnapshotFromWorkbook(rawWorkbook(rows, options), 'controle.xlsx', agency, params);

test('un doublon brut A:H ou A:G bloque le calcul avant les seuils et la qualification', () => {
  const rows = pilotRows();
  const original = run(rows).snapshot;
  assert.deepEqual([original.summary.duelWon, original.summary.duelTotal,
    original.operationalScore.goalsFor, original.operationalScore.goalsAgainst], [40, 80, 3, 1]);
  for (const temperature of [true, false]) {
    for (const kind of ['DECHG','CHG','ZONAGE']) {
      const row = rows.find(r => r[2] === kind);
      const rejected = run([...rows, [...row]], '058', {temperature});
      assert.equal(rejected.ok, false);
      assert.match(rejected.error.message, /doublon.*lignes .*142/i);
      assert.equal(rejected.snapshot, undefined);
    }
  }
  assert.equal(run([...rows.slice(0, 68), rows.at(-1), rows.at(-1)]).ok, false);
});

test('deux opérations différant sur une seule cellule restent distinctes, même position et même minute', () => {
  const rows = pilotRows(), original = rows[0];
  for (const [i,value] of ['AUTRE',original[1]+1/86400,'CHG','AUTRE-P','AUTRE-T','01K','AQ',0].entries()) {
    const next = [...original]; next[i] = value;
    const r = run([...rows, next]);
    assert.equal(r.ok, true, 'cellule ' + i);
    assert.equal(r.snapshot.summary.sourceRows, rows.length+1);
  }
});

test('plusieurs services de jour ou de nuit ne sont pas cumulés, même avec une plage réduite', () => {
  for (const [agency,startHour] of [['058',13],['01K',22]]) {
    const blocks = ['2026-11-10','2026-11-11'].map(date=>pilotRows(agency,{date,startHour}));
    for (const rows of [blocks.flat(), blocks.flat().reverse()]) {
      const result = run(rows,agency,{}, {start:'13:00',end:'13:30'});
      assert.equal(result.ok,false);
      assert.match(result.error.message,/plusieurs services/i);
    }
  }
});

test('minuit reste dans le service de nuit, une trace isolée est signalée sans effacement', () => {
  const rows = pilotRows('01K',{startHour:22});
  const valid = run(rows, '01K');
  assert.equal(valid.ok,true);
  assert.equal(valid.snapshot.match.date,'2026-11-10');
  const earlier = [...rows[0]]; earlier[1]=serial('2026-11-10',3600);
  const withTrace = run([earlier,...rows], '01K');
  assert.equal(withTrace.ok,true);
  assert.equal(withTrace.snapshot.summary.sourceRows,141);
  assert.match(withTrace.snapshot.validation.warnings.join(' '), /isolée/);
  const another = [...earlier]; another[1]+=60/86400;
  assert.equal(run([earlier,another,...rows],'01K').ok,false);
});
