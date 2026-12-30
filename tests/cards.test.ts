import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import {
  isCardLiteral,
  standardDeck,
  faceFile,
  DECK_SUITS,
  DECK_RANKS,
  cardRank,
  cardSuit,
} from '../src/cards.ts';

test('standard 54 deck: suits d, c, h, s (lowercase), ranks A..K, jokers last, top first', () => {
  const d = standardDeck(54);
  assert.equal(d.length, 54);
  assert.equal(d[0], 'Ad');
  assert.equal(d[12], 'Kd');
  assert.equal(d[13], 'Ac');
  assert.equal(d[26], 'Ah');
  assert.equal(d[27], '2h');
  assert.equal(d[51], 'Ks');
  assert.deepEqual(d.slice(52), ['JOKER-B', 'JOKER-C']);
});

test('standard 52 deck drops the jokers', () => {
  const d = standardDeck(52);
  assert.equal(d.length, 52);
  assert.equal(d[0], 'Ad');
  assert.equal(d[51], 'Ks');
  assert.ok(!d.includes('JOKER-B'));
});

test('suit and rank constants are in the agreed order', () => {
  assert.deepEqual([...DECK_SUITS], ['d', 'c', 'h', 's']);
  assert.deepEqual([...DECK_RANKS], ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K']);
});

test('card literals accepted and rejected', () => {
  for (const ok of ['Ah', '10h', 'Kd', '2d', 'Jc', 'JOKER-B', 'JOKER-C']) {
    assert.equal(isCardLiteral(ok), true, ok);
  }
  for (const bad of ['AH', '10H', 'Kd'.toUpperCase(), 'AS', 'ah', '1H', '11H', '0S', 'JOKER-A', 'JOKER1', '10X', 'A', '10', 'H10', 'JOKER-1']) {
    assert.equal(isCardLiteral(bad), false, bad);
  }
});

test('literal maps to the Vector Cards file name', () => {
  assert.equal(faceFile('Ah'), 'HEART-1.svg');
  assert.equal(faceFile('10h'), 'HEART-10.svg');
  assert.equal(faceFile('Jh'), 'HEART-11-JACK.svg');
  assert.equal(faceFile('Qh'), 'HEART-12-QUEEN.svg');
  assert.equal(faceFile('Kh'), 'HEART-13-KING.svg');
  assert.equal(faceFile('As'), 'SPADE-1.svg');
  assert.equal(faceFile('2d'), 'DIAMOND-2.svg');
  assert.equal(faceFile('Kc'), 'CLUB-13-KING.svg');
  assert.equal(faceFile('JOKER-B'), 'JOKER-2.svg');
  assert.equal(faceFile('JOKER-C'), 'JOKER-3.svg');
  assert.equal(faceFile('nope'), undefined);
});

test('every standard 54 literal maps to an existing face asset', () => {
  // asset files live in assets/faces of the repo; check them from disk
  const dir = new URL('../assets/faces/', import.meta.url);
  for (const lit of standardDeck(54)) {
    const f = faceFile(lit);
    assert.ok(f, lit);
    assert.ok(existsSync(new URL(f!, dir)), `${lit} -> ${f}`);
  }
});

test('card rank is numeric A=1..K=13 with both jokers 14, suit is d/c/h/s or null for jokers', () => {
  assert.equal(cardRank('Ad'), 1);
  assert.equal(cardRank('2s'), 2);
  assert.equal(cardRank('10h'), 10);
  assert.equal(cardRank('Jc'), 11);
  assert.equal(cardRank('Qd'), 12);
  assert.equal(cardRank('Ks'), 13);
  assert.equal(cardRank('JOKER-B'), 14);
  assert.equal(cardRank('JOKER-C'), 14);
  for (const lit of standardDeck(54)) {
    assert.ok(cardSuit(lit) === null || ['d', 'c', 'h', 's'].includes(cardSuit(lit)!));
  }
  assert.equal(cardSuit('Ah'), 'h');
  assert.equal(cardSuit('10d'), 'd');
  assert.equal(cardSuit('JOKER-B'), null);
  assert.equal(cardSuit('JOKER-C'), null);
});
