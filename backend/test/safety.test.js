const test = require('node:test');
const assert = require('node:assert/strict');
const { check, describe, allergyList } = require('../src/safety');
const m = (id, name, more = {}) => ({ id, name, ...more });
const kinds = (f) => f.map((x) => `${x.kind}:${x.severity}`);

test('names are reduced to the substance', () => {
  for (const [name, ingredient] of [['Metformin 500mg', 'metformin'], ['Paracetamol 500mg (Napa)', 'paracetamol'], ['Esomeprazole 20mg', 'esomeprazole'], ['Salbutamol Inhaler', 'salbutamol'], ['Zyxol 5 mg tablets', 'zyxol'], ['Levocetirizine 5mg', 'levocetirizine']]) assert.equal(describe(m(1, name)).ingredient, ingredient);
  assert.equal(describe(m(1, 'Napa Extra', { ingredient: 'Paracetamol' })).drugClass, 'analgesic');
});
test('allergy words', () => {
  assert.deepEqual(allergyList('Penicillins, NSAIDs; peanut allergy'), ['penicillin', 'nsaid', 'peanut']);
  assert.deepEqual(allergyList('None'), []);
  assert.deepEqual(allergyList('no known allergies'), []);
});
test('penicillin allergy blocks penicillins and warns for cephalosporins', () => {
  assert.deepEqual(kinds(check({ cart: [m(1, 'Amoxicillin 500mg')], allergies: 'penicillin' })), ['allergy:severe']);
  assert.deepEqual(kinds(check({ cart: [m(1, 'Amoxicillin 500mg')], allergies: 'ampicillin' })), ['allergy:severe']);
  assert.deepEqual(kinds(check({ cart: [m(1, 'Cefuroxime 500mg')], allergies: 'penicillin' })), ['allergy:moderate']);
  assert.deepEqual(kinds(check({ cart: [m(1, 'Azithromycin 500mg')], allergies: 'penicillin' })), []);
  assert.deepEqual(kinds(check({ cart: [m(1, 'Diclofenac Gel')], allergies: 'aspirin' })), ['allergy:severe']);
});
test('interaction rules work in both directions, for every strength, and against recent orders', () => {
  const rules = [{ severity: 'severe', clinical_description: 'bleeding', a_name: 'Aspirin', b_name: 'Warfarin' }];
  assert.deepEqual(kinds(check({ cart: [m(1, 'Warfarin 5mg'), m(2, 'Aspirin 75mg')], rules })), ['interaction:severe']);
  const f = check({ cart: [m(1, 'Aspirin 300mg')], current: [m(2, 'Warfarin 3mg', { days_left: 0 })], rules });
  assert.deepEqual(kinds(f), ['interaction:severe']);
  assert.match(f[0].message, /ordered recently/);
});
test('the same substance or group twice, and too early', () => {
  assert.deepEqual(kinds(check({ cart: [m(1, 'Metformin 500mg'), m(2, 'Metformin 850mg')] })), ['duplicate:moderate']);
  assert.deepEqual(kinds(check({ cart: [m(1, 'Omeprazole 20mg'), m(2, 'Pantoprazole 40mg')] })), ['duplicate:moderate']);
  assert.deepEqual(kinds(check({ cart: [m(1, 'Paracetamol'), m(2, 'Vitamin C')] })), []);
  assert.deepEqual(kinds(check({ cart: [m(1, 'Amlodipine 5mg')], current: [m(1, 'Amlodipine 5mg', { days_left: 6 })] })), ['too_early:severe']);
  assert.deepEqual(kinds(check({ cart: [m(1, 'Amlodipine 5mg')], current: [m(1, 'Amlodipine 5mg', { days_left: 0 })] })), []);
});
