// Card literals and the standard deck.
//
// A card literal is a rank plus a lowercase suit: Ah, 2d ... 10h, Js, Qc, Kh, plus JOKER-B
// and JOKER-C for the two jokers we ship (JOKER-2.svg and JOKER-3.svg of
// Vector Cards 3.2; JOKER-1 is unused).

/** Source of a card literal pattern; the parser builds its token regex from the same text. */
export const CARD_LITERAL_SRC = '(?:10|[2-9AJQK])[dchs]|JOKER-[BC]';

export const DECK_SUITS = ['d', 'c', 'h', 's'] as const;
export const DECK_RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'] as const;
export const JOKERS = ['JOKER-B', 'JOKER-C'] as const;

const SUIT_FILE: Record<string, string> = {
  d: 'DIAMOND',
  c: 'CLUB',
  h: 'HEART',
  s: 'SPADE',
};

const RANK_NUM: Record<string, number> = {
  A: 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9, '10': 10,
  J: 11, Q: 12, K: 13,
};

const FACE_SUFFIX: Record<number, string> = {
  11: '-JACK',
  12: '-QUEEN',
  13: '-KING',
};

const CARD_RE = /^((?:10|[2-9AJQK]))[dchs]$/;
const ANY_CARD_RE = new RegExp(`^(?:${CARD_LITERAL_SRC})$`);

export function isCardLiteral(s: string): boolean {
  return ANY_CARD_RE.test(s);
}

/** The standard deck, top card first: suits d, c, h, s each A..K, then the jokers for 54. */
export function standardDeck(count: 52 | 54): string[] {
  const out: string[] = [];
  for (const suit of DECK_SUITS) {
    for (const rank of DECK_RANKS) out.push(rank + suit);
  }
  if (count === 54) out.push(...JOKERS);
  return out;
}

/** File name of a card face inside assets/faces, or undefined for an unknown literal. */
export function faceFile(lit: string): string | undefined {
  if (lit === 'JOKER-B') return 'JOKER-2.svg';
  if (lit === 'JOKER-C') return 'JOKER-3.svg';
  const m = CARD_RE.exec(lit);
  if (!m) return undefined;
  const rank = m[1];
  const suit = lit[lit.length - 1];
  const n = RANK_NUM[rank];
  const suffix = FACE_SUFFIX[n] ?? '';
  return `${SUIT_FILE[suit]}-${n}${suffix}.svg`;
}
/** Numeric rank order of a card literal: A=1, 2..10, J=11, Q=12, K=13, both jokers 14. */
export function cardRank(lit: string): number {
  if (lit === 'JOKER-B' || lit === 'JOKER-C') return 14;
  const m = CARD_RE.exec(lit);
  if (!m) throw new Error(`not a card literal: '${lit}'`);
  const rank = m[1];
  if (rank === 'A') return 1;
  if (rank === 'J') return 11;
  if (rank === 'Q') return 12;
  if (rank === 'K') return 13;
  return Number(rank);
}

/** Suit character d, c, h or s of a card literal, or null for a joker. */
export function cardSuit(lit: string): string | null {
  if (lit === 'JOKER-B' || lit === 'JOKER-C') return null;
  if (!CARD_RE.test(lit)) throw new Error(`not a card literal: '${lit}'`);
  return lit[lit.length - 1];
}