import test from 'node:test';
import assert from 'node:assert/strict';
import { toSpokenPlaceNames } from './placePronunciation';

test('toSpokenPlaceNames fixes Kasauli, Jan Marg and other North India names', () => {
  assert.equal(toSpokenPlaceNames('Kasauli Ridge'), 'Kuh-sow-lee Ridge');
  assert.equal(toSpokenPlaceNames('Return: Jan Marg'), 'Return: Jaan Marg');
  assert.equal(toSpokenPlaceNames('Madhya Marg, Chandigarh'), 'Mudh-ya Marg, Chun-di-garh');
  assert.equal(toSpokenPlaceNames('Via Panchkula to Zirakpur'), 'Via Punch-koo-la to Zee-rak-poor');
  assert.equal(toSpokenPlaceNames('NH-5 Dharampur climb'), 'NH-5 Dha-ram-poor climb');
});

test('toSpokenPlaceNames leaves unrelated text untouched and is case-insensitive', () => {
  assert.equal(toSpokenPlaceNames('Turn left in 200 m'), 'Turn left in 200 m');
  assert.equal(toSpokenPlaceNames('KASAULI'), 'Kuh-sow-lee');
  assert.equal(toSpokenPlaceNames('kasauli'), 'Kuh-sow-lee');
  // Whole-word matching only: a substring inside another word is not rewritten.
  assert.equal(toSpokenPlaceNames('Kasaulians'), 'Kasaulians');
});
