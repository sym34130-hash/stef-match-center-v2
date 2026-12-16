import test from 'node:test';
import assert from 'node:assert/strict';
import {parsePilotAgencies} from '../server/pilot-config.mjs';

const agency = (code, accessCode, canImport = true) => ({code, name:'Agence synthétique', accessCode, canImport});
test('V2 : configuration explicite, sans secret ni agence de secours', () => {
  for (const json of [undefined, '', '{}', '[]', '{invalid']) assert.throws(() => parsePilotAgencies(json));
});
test('V2 : accès écriture et lecture seule de la même agence conservés', () => {
  const entries = [agency('TST','synthetic-writer'),agency('TST','synthetic-reader',false)];
  assert.deepEqual(parsePilotAgencies(JSON.stringify(entries)),entries);
});
test('V2 : chemins, codes réutilisés et secrets vides rejetés sans les exposer', () => {
  for (const entries of [[agency('../BAD','do-not-echo')],[agency('TST','')],
    [agency('TST','do-not-echo'),agency('OTH','do-not-echo')]]) {
    assert.throws(() => parsePilotAgencies(JSON.stringify(entries)),error => !error.message.includes('do-not-echo'));
  }
});
