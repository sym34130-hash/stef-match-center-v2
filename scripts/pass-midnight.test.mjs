import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { buildSnapshotFromWorkbook } from '../server/ah-engine.mjs';
import { buildLot5Candidates } from '../server/ah/metrics.mjs';
import { compareZonage } from '../server/ah/numerics.mjs';
import { rawWorkbook, serial } from '../tests/fixtures/pilot-workbook.mjs';

const day = '2026-12-31';
const at = seconds => serial(day, seconds);
const row = (seconds, type, position, trip) =>
  ['TEST', at(seconds), type, position, trip, '01K', 'EX', type === 'DECHG' ? 0 : null];
// Un opérateur qualifié, indépendamment des lignes utilisées pour les Passes.
const loading = Array.from({length: 70}, (_, i) => row(22 * 3600 + i * 180, 'CHG', 'C' + i, 'CHARGE'));
function snapshot(rows, params = {}) {
  const result = buildSnapshotFromWorkbook(rawWorkbook([...loading, ...rows]), 'test.xlsx', '01K', params);
  assert.equal(result.ok, true, result.error?.message);
  return result.snapshot;
}

test('Passes : le même délai de dix minutes donne le même score de part et d’autre de minuit', () => {
  for (const hour of [22, 23]) {
    const rows = Array.from({length: 15}, (_, i) => {
      const t = hour * 3600 + 55 * 60 + i * 10;
      return [row(t, 'DECHG', 'D' + i, 'R'), row(t + 600, 'ZONAGE', 'D' + i, 'Z')];
    }).flat();
    const s = snapshot(rows.reverse());
    assert.equal(s.match.date, day);
    assert.equal(s.zonageDiagnostic.onTimePositions, 15);
    assert.deepEqual([s.summary.duelWon, s.summary.duelTotal, s.summary.passRate], [30, 30, 100]);
    assert.deepEqual(s.operationalScore.indicators,
      {passRate: 100, loadingPercent: 0, unloadingPercent: 100, possessionPercent: 100});
    assert.deepEqual([s.operationalScore.goalsFor, s.operationalScore.goalsAgainst], [3, 1]);
    assert.deepEqual(s.hourlyPerformance.map(p => [p.hour, p.won, p.total]), [[hour, 15, 15]]);
    assert.equal(s.overallHourlyPerformance.find(p => p.hour === (hour + 1) % 24).won, 15);
    assert.equal(s.positions.filter(p => p.duelWon && p.delayMinutes === 10).length, 15);
    assert.deepEqual(s.coach.travelRisks, []);
  }
});

test('Passes : seuil inclus à la minute, année suivante, délai réellement négatif et jour complet', () => {
  const start = at(23 * 3600 + 45 * 60);
  const next = seconds => serial('2027-01-01', seconds);
  assert.equal(compareZonage(at(86400 - 1), next(0), 30).seconds, 60);
  for (const minutes of [29, 30, 31]) {
    const end = next((minutes - 15) * 60 + 59);
    assert.deepEqual(compareZonage(start, end, 30), {seconds: minutes * 60, won: minutes <= 30, reason: null});
  }
  assert.equal(compareZonage(start, next(15 * 60 + 1), 30, {granularity: 'second'}).won, false);
  assert.equal(compareZonage(start, at(5 * 60), 30).reason, 'zonage-before-reception');
  assert.equal(compareZonage(start, start + 1, 30).won, false);
  assert.equal(compareZonage(start, start + 1, 30, {arithmetic: 'excel-fraction-parity'}).won, false);
  assert.equal(compareZonage(start, null, 30).won, false);
});

test('Passes : une seconde réception autour de minuit ne change pas la qualification historique', () => {
  const rows = [row(86400 - 20 * 60, 'DECHG', 'P', 'R'), row(86400 + 60, 'DECHG', 'P', 'R'),
    row(86400 + 11 * 60, 'ZONAGE', 'P', 'Z')];
  const s = snapshot(rows);
  const receipts = s.candidate.qualification.filter(r => r.operationType === 'DECHG');
  assert.deepEqual(receipts.map(r => [r.retained, r.reason]),
    [[false, 'reception-not-first-minute'], [true, null]]);
  assert.deepEqual([s.summary.duelWon, s.summary.duelTotal], [2, 2]);
  assert.deepEqual(s.hourlyPerformance.map(p => [p.hour, p.won]), [[0, 1]]);
});

test('Passes : premier zonage daté, ordre Excel indifférent, exclusions et périmètre de référence conservés', () => {
  const rows = [row(86400 + 40 * 60, 'ZONAGE', 'P', 'MATIN'),
    row(86400 - 5 * 60, 'ZONAGE', 'P', 'SOIR'), row(86400 - 15 * 60, 'DECHG', 'P', 'R')];
  for (const input of [rows, [...rows].reverse()]) {
    const s = snapshot(input);
    assert.deepEqual([s.summary.duelWon, s.summary.duelTotal], [3, 3]);
    const morning = snapshot(input, {start: '00:00', end: '06:00'});
    assert.deepEqual([morning.summary.duelWon, morning.summary.duelTotal], [1, 1]);
    const excluded = snapshot(input, {excludedTravelCodes: ['SOIR']});
    assert.deepEqual([excluded.summary.duelWon, excluded.summary.duelTotal], [0, 2]);
    assert.deepEqual(snapshot(input).operationalScore, s.operationalScore);
  }
});

test('Passes : le calcul intermédiaire et le snapshot concordent, même avec une cible personnalisée', () => {
  const profile = JSON.parse(readFileSync(new URL('../config/operational-profiles.json', import.meta.url))).montpellier01k;
  const rows = [row(86400 - 10 * 60, 'DECHG', 'P', 'R'), row(86400 + 17 * 60, 'ZONAGE', 'P', 'Z')];
  for (const zonageMinutes of [26, 27]) {
    const raw = buildLot5Candidates(rawWorkbook([...loading, ...rows]), profile,
      {loadingTargetSeconds: 165, unloadingTargetSeconds: 60, zonageMinutes});
    const s = snapshot(rows, {criteria: {zonageMinutes}});
    assert.deepEqual(raw.passes.rows.map(p => p.dzSeconds), [1620, 1620]);
    assert.equal(raw.passes.won, zonageMinutes === 27 ? 2 : 0);
    assert.equal(s.summary.duelWon, raw.passes.won);
    assert.equal(s.summary.passRate, raw.passes.percent);
  }
});
