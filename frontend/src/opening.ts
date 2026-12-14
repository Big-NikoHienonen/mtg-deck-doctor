// The start of a game of Commander, apart from the page: the shuffle, the opening hand and the mulligan. Arena
// (ArenaTable.tsx) shows it.
//
// The rules are the London mulligan with the free first mulligan of a multiplayer game (rule 103.5c): you draw seven
// cards, and each time you mulligan you shuffle everything back and draw seven again. Keeping a hand, you then put
// a card on the bottom of your library for each mulligan you took after the first one. So the first mulligan costs
// nothing, the second costs a card, and so on. The commander isn't in the library: it waits in the command zone.

export const HAND_SIZE = 7;

// A number from 0 up to, not including, 1, as Math.random gives. It is a parameter so the tests can fix the shuffle.
export type Random = () => number;

// 53 random bits from the browser's own source, which Math.random is not meant to be.
export function secureRandom(): number {
  const bits = new Uint32Array(2);
  crypto.getRandomValues(bits);
  return (bits[0] * 2 ** 21 + (bits[1] >>> 11)) / 2 ** 53;
}

// A new order for the items, every order as likely as any other (Fisher–Yates). The list given is left as it is.
export function shuffled<T>(items: readonly T[], random: Random): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export type Opening = {
  // The cards in hand, in the order they were drawn.
  hand: string[];
  // The rest of the deck, the top card first.
  library: string[];
  // How many times the hand was thrown back so far.
  mulligans: number;
  // Whether the hand is kept, and the cards put on the bottom with it.
  kept: boolean;
};

// How many cards go on the bottom when a hand is kept after `mulligans` mulligans: none for the free first one.
export const bottomCount = (mulligans: number): number => Math.max(0, mulligans - 1);

// How many cards the hand has once it is kept.
export const keepSize = (mulligans: number): number => HAND_SIZE - bottomCount(mulligans);

// Shuffles the deck and draws a hand. `deck` is the library as it stands before the game, so not the commander.
export function deal(deck: readonly string[], random: Random, mulligans = 0): Opening {
  if (deck.length < HAND_SIZE) throw new Error(`A deck needs at least ${HAND_SIZE} cards to deal a hand, and this one has ${deck.length}.`);
  const order = shuffled(deck, random);
  return { hand: order.slice(0, HAND_SIZE), library: order.slice(HAND_SIZE), mulligans, kept: false };
}

// A mulligan can be taken until keeping would leave no cards at all.
export function canMulligan(opening: Opening): boolean {
  return !opening.kept && keepSize(opening.mulligans + 1) >= 1;
}

// Shuffles the hand back into the library and draws seven new cards.
export function mulligan(opening: Opening, random: Random): Opening {
  if (!canMulligan(opening)) throw new Error("This hand can't be mulliganed.");
  return deal([...opening.hand, ...opening.library], random, opening.mulligans + 1);
}

// Keeps the hand, putting the cards at the given places in it (0 is the first card) on the bottom of the library,
// in that order. It takes exactly as many as the mulligans call for: none, if there were none or one.
export function keep(opening: Opening, bottom: readonly number[]): Opening {
  if (opening.kept) throw new Error("This hand is already kept.");
  const need = bottomCount(opening.mulligans);
  const valid = bottom.every((i) => Number.isInteger(i) && i >= 0 && i < opening.hand.length) && new Set(bottom).size === bottom.length;
  if (bottom.length !== need || !valid) throw new Error(`Keeping this hand takes ${need} different cards from it for the bottom.`);
  return {
    hand: opening.hand.filter((_, i) => !bottom.includes(i)),
    library: [...opening.library, ...bottom.map((i) => opening.hand[i])],
    mulligans: opening.mulligans,
    kept: true,
  };
}
