/**
 * Tests for the opening hand and the mulligan (frontend/src/opening.ts). It is plain TypeScript with no imports
 * beyond the module itself, so Node runs it as it is (Node 22.18 or later; on 22.6 to 22.17 add
 * --experimental-strip-types). Run with
 *
 *     node tests/test_opening.ts
 */

import { HAND_SIZE, bottomCount, canMulligan, deal, keep, keepSize, mulligan, secureRandom, shuffled } from "../frontend/src/opening.ts";

let pass = 0, fail = 0;
const check = (name: string, ok: unknown, detail = "") => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + name + (detail ? `  [${detail}]` : "")); };

// A seeded generator (mulberry32), so a run is the same every time.
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const sorted = (xs: readonly string[]) => [...xs].sort().join("|");

// A 99-card deck with plenty of repeats, like a real one: 36 Forests and 8 Islands, and 55 different cards.
const deck = [...Array(36).fill("Forest"), ...Array(8).fill("Island"), ...Array.from({ length: 55 }, (_, i) => `Card ${i + 1}`)];
check("the test deck has 99 cards", deck.length === 99);

// ---- the shuffle
{
  const input = ["a", "b", "c", "d", "e"];
  const copy = [...input];
  const out = shuffled(input, seeded(1));
  check("a shuffle leaves the list it was given alone", JSON.stringify(input) === JSON.stringify(copy));
  check("a shuffle has the same cards", sorted(out) === sorted(input));
  check("the same seed gives the same order", JSON.stringify(shuffled(input, seeded(7))) === JSON.stringify(shuffled(input, seeded(7))));
  check("a different seed gives another order", JSON.stringify(shuffled(input, seeded(7))) !== JSON.stringify(shuffled(input, seeded(8))));
  check("an empty list and a list of one are fine", shuffled([], seeded(1)).length === 0 && shuffled(["x"], seeded(1))[0] === "x");

  // Every one of the 24 orders of four cards comes up about 1000 times in 24000.
  const rand = seeded(42);
  const seen = new Map<string, number>();
  for (let i = 0; i < 24000; i++) {
    const key = shuffled(["a", "b", "c", "d"], rand).join("");
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  const counts = [...seen.values()];
  check("all 24 orders of four cards come up", seen.size === 24, String(seen.size));
  check("and about as often as each other", counts.every((n) => n > 850 && n < 1150), `${Math.min(...counts)} to ${Math.max(...counts)}`);

  // Any card is as likely to be on top as any other.
  const top = new Map<number, number>();
  const rand2 = seeded(5);
  const ten = Array.from({ length: 10 }, (_, i) => i);
  for (let i = 0; i < 20000; i++) {
    const t = shuffled(ten, rand2)[0];
    top.set(t, (top.get(t) ?? 0) + 1);
  }
  check("each of ten cards is on top about a tenth of the time", [...top.values()].every((n) => n > 1800 && n < 2200) && top.size === 10, `${Math.min(...top.values())} to ${Math.max(...top.values())}`);
}

check("the secure random number is at least 0 and under 1", Array.from({ length: 2000 }, secureRandom).every((x) => x >= 0 && x < 1));
check("and is spread over that range", Math.abs(Array.from({ length: 4000 }, secureRandom).reduce((a, b) => a + b, 0) / 4000 - 0.5) < 0.03);

// ---- the rules of the mulligan, as numbers
check("the hand is seven cards", HAND_SIZE === 7);
check("nothing goes on the bottom with no mulligan or with the free one", bottomCount(0) === 0 && bottomCount(1) === 0);
check("then one card for each mulligan after the first", [2, 3, 4, 5, 6, 7].map(bottomCount).join() === "1,2,3,4,5,6");
check("the hand kept is 7, 7, 6, 5, 4, 3, 2, 1", [0, 1, 2, 3, 4, 5, 6, 7].map(keepSize).join() === "7,7,6,5,4,3,2,1");

// ---- dealing
{
  const o = deal(deck, seeded(3));
  check("a hand is seven cards and the library is the rest", o.hand.length === 7 && o.library.length === 92);
  check("the hand and the library are the whole deck", sorted([...o.hand, ...o.library]) === sorted(deck));
  check("a new deal has no mulligans and isn't kept", o.mulligans === 0 && o.kept === false);
  check("the deck given is left alone", deck.length === 99 && deck[0] === "Forest");
  check("a deck of seven cards deals them all", deal(deck.slice(0, 7), seeded(1)).library.length === 0);
  let threw = false;
  try { deal(deck.slice(0, 6), seeded(1)); } catch { threw = true; }
  check("a deck of six can't deal a hand", threw);
  check("the same seed deals the same hand", JSON.stringify(deal(deck, seeded(9)).hand) === JSON.stringify(deal(deck, seeded(9)).hand));
}

// ---- mulligan
{
  const rand = seeded(11);
  let o = deal(deck, rand);
  const first = o;
  const m1 = mulligan(o, rand);
  check("a mulligan counts", m1.mulligans === 1 && m1.hand.length === 7 && m1.kept === false);
  check("the first mulligan is free: a new hand of seven, nothing to bottom", bottomCount(m1.mulligans) === 0);
  check("a mulligan leaves the deck whole", sorted([...m1.hand, ...m1.library]) === sorted(deck));
  check("a mulligan leaves the hand it was taken from as it was", first.mulligans === 0 && first.hand.length === 7);

  // The old hand goes back into the library: over many mulligans the new hand is mostly different cards.
  let same = 0;
  const rand2 = seeded(2);
  for (let i = 0; i < 500; i++) {
    const a = deal(deck, rand2);
    const b = mulligan(a, rand2);
    if (JSON.stringify(a.hand) === JSON.stringify(b.hand)) same++;
  }
  check("a mulligan draws a new hand", same === 0, `${same} of 500 the same`);

  // A card in the old hand can come back, so the old hand really went into the shuffle.
  let returned = 0;
  const rand3 = seeded(4);
  const distinct = Array.from({ length: 99 }, (_, i) => `Card ${i}`);
  for (let i = 0; i < 2000; i++) {
    const a = deal(distinct, rand3);
    const b = mulligan(a, rand3);
    if (b.hand.some((c) => a.hand.includes(c))) returned++;
  }
  // Seven cards drawn from 99 include one of the old seven about 40% of the time (1 - C(92,7)/C(99,7)).
  check("the old hand is shuffled back in: about 40% of new hands share a card with it", returned > 700 && returned < 900, `${returned} of 2000`);

  // Down to the last card.
  o = deal(deck, rand);
  let taken = 0;
  while (canMulligan(o)) { o = mulligan(o, rand); taken++; }
  check("you can mulligan seven times, down to a hand of one", taken === 7 && keepSize(o.mulligans) === 1);
  let threw = false;
  try { mulligan(o, rand); } catch { threw = true; }
  check("and not an eighth time", threw && !canMulligan(o));
  check("every hand along the way kept the deck whole", sorted([...o.hand, ...o.library]) === sorted(deck));
}

// ---- keeping
{
  const rand = seeded(21);
  const o0 = deal(deck, rand);
  const k0 = keep(o0, []);
  check("keeping the first hand bottoms nothing", k0.kept && k0.hand.length === 7 && JSON.stringify(k0.hand) === JSON.stringify(o0.hand) && JSON.stringify(k0.library) === JSON.stringify(o0.library));

  const o1 = mulligan(o0, rand);
  const k1 = keep(o1, []);
  check("after the free mulligan the hand is still seven", k1.hand.length === 7 && k1.mulligans === 1);

  const o2 = mulligan(o1, rand);
  let threw = false;
  try { keep(o2, []); } catch { threw = true; }
  check("after the second mulligan keeping needs a card for the bottom", threw);
  const k2 = keep(o2, [3]);
  check("keeping with one bottomed leaves six", k2.hand.length === 6 && k2.kept);
  check("the card goes to the bottom of the library", k2.library[k2.library.length - 1] === o2.hand[3] && k2.library.length === 93);
  check("the card is out of the hand, and the others stay in order", JSON.stringify(k2.hand) === JSON.stringify(o2.hand.filter((_, i) => i !== 3)));
  check("the rest of the library is as it was, above it", JSON.stringify(k2.library.slice(0, 92)) === JSON.stringify(o2.library));
  check("a kept hand and the library are the whole deck", sorted([...k2.hand, ...k2.library]) === sorted(deck));

  const o3 = mulligan(o2, rand);
  const k3 = keep(o3, [5, 1]);
  check("with two to bottom, they go under in the order chosen", k3.library.slice(-2).join() === [o3.hand[5], o3.hand[1]].join() && k3.hand.length === 5);

  // A deck has duplicates: the cards are told apart by where they sit in the hand, so two Forests are two cards.
  const lands = ["Forest", "Forest", "Forest", "Forest", "Forest", "Forest", "Forest", "Island", "Island", "Island"];
  const twice = mulligan(mulligan(deal(lands, rand), rand), rand);
  const kept = keep(twice, [0]);
  check("bottoming one of several of the same card takes one", kept.hand.length === 6 && sorted([...kept.hand, ...kept.library]) === sorted(lands));

  const bad: Record<string, number[]> = { "too few": [], "too many": [0, 1], "out of range": [7], "negative": [-1], "not a whole number": [1.5] };
  for (const [label, picks] of Object.entries(bad)) {
    let rejected = false;
    try { keep(o2, picks); } catch { rejected = true; }
    check(`keeping is refused with a bottom that is ${label}`, rejected);
  }
  let dup = false;
  try { keep(o3, [2, 2]); } catch { dup = true; }
  check("keeping is refused with the same place twice", dup);

  let again = false;
  try { keep(k0, []); } catch { again = true; }
  check("a kept hand can't be kept again", again);
  let after = false;
  try { mulligan(k0, rand); } catch { after = true; }
  check("a kept hand can't be mulliganed", after && !canMulligan(k0));

  let one = false;
  try { keep(o0, [0]); } catch { one = true; }
  check("with no mulligan, bottoming a card is refused", one);
}

// ---- a long run of games: the deck is always whole and the hand is the right size
{
  const rand = seeded(99);
  let ok = true;
  for (let game = 0; game < 300 && ok; game++) {
    let o = deal(deck, rand);
    const wanted = Math.floor(rand() * 8);
    while (o.mulligans < wanted && canMulligan(o)) o = mulligan(o, rand);
    const need = bottomCount(o.mulligans);
    const picks = shuffled([0, 1, 2, 3, 4, 5, 6], rand).slice(0, need);
    const k = keep(o, picks);
    ok = k.hand.length === keepSize(o.mulligans) && k.hand.length + k.library.length === 99 && sorted([...k.hand, ...k.library]) === sorted(deck);
  }
  check("300 random games: the hand is the size the rules give and the deck stays whole", ok);
}

console.log(`\n${pass}/${pass + fail} passed`); process.exit(fail ? 1 : 0);
