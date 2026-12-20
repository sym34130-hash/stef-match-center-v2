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

test('des réceptions contradictoires écartées ne déclenchent pas de fausse alerte à l’import ou dans le Coach', () => {
  const rows = pilotRows();
  const ref = run(rows).snapshot;
  for (const [operator, hour, position] of [[rows[0][0], 12, '0'], ['HORS SEUIL', 14, 'P-TEST']]) {
    const extra = ['V1', 'V2'].map(code => [
      operator, serial('2026-11-10', hour * 3600), 'DECHG', position, code, '058', 'EX', 0,
    ]);
    const {snapshot} = run([...rows, ...extra]);
    assert.equal(snapshot.summary.sourceRows, rows.length + 2);
    assert.equal(snapshot.summary.operations, ref.summary.operations);
    assert.deepEqual(snapshot.validation.warnings, []);
    assert.equal(snapshot.validation.importReadiness.status, 'complete');
    assert.deepEqual(snapshot.coach.alerts, ref.coach.alerts);
    assert.deepEqual(snapshot.operationalScore, ref.operationalScore);
    assert.deepEqual(snapshot.hourlyPerformance, ref.hourlyPerformance);
    assert.deepEqual(snapshot.zonageDiagnostic, ref.zonageDiagnostic);
  }
});

test('une position liée à deux voyages retenus reste signalée sans annoncer un blocage des KPI', () => {
  const rows = pilotRows();
  const other = [...rows[0]];
  other[4] = 'AUTRE-VOYAGE';
  const input = [...rows, other];
  const {snapshot} = run(input);
  assert.equal(snapshot.zonageDiagnostic.unqualifiableReasons.receptions_contradictoires, 1);
  assert.match(snapshot.validation.warnings.join(' '), /plusieurs voyages/);
  assert.doesNotMatch(snapshot.validation.warnings.join(' '), /blocked|bloqu/i);
  assert.equal(snapshot.validation.importReadiness.status, 'complete');

  // The later reception is discarded by the first-minute rule, leaving just one trip.
  const later = [...other];
  later[1] += 60 / 86400;
  const filtered = run([...rows, later]).snapshot;
  assert.doesNotMatch(filtered.validation.warnings.join(' '), /plusieurs voyages|blocked|bloqu/i);
  assert.equal(filtered.candidate.possessionReliability.ambiguous, 1);

  const excluded = run(input, '058', {}, {excludedTravelCodes: [other[4]]}).snapshot;
  assert.deepEqual(excluded.validation.warnings, []);
  assert.deepEqual(excluded.operationalScore, run(rows).snapshot.operationalScore);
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
