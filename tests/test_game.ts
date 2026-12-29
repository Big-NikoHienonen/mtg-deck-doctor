/**
 * Tests for the turns and the moving of cards after the opening hand (frontend/src/game.ts). It is plain
 * TypeScript, so Node runs it as it is (Node 22.18 or later; on 22.6 to 22.17 add --experimental-strip-types).
 * Run with
 *
 *     node tests/test_game.ts
 */

import { LAND_DROPS, PLACES, arrangeTop, battlefieldOf, canDraw, cardKind, castCommander, colorsOnBattlefield, commanderTax, draw, moveCard, nextTurn, overLandDrop, play, putOnLibrary, shuffleLibrary, startGame, takeFromLibrary, takeToTop, toggleTapped, turnedAfter } from "../frontend/src/game.ts";
import type { Game, Kind, Look, Place, Zone } from "../frontend/src/game.ts";
import { deal, keep, mulligan, shuffled } from "../frontend/src/opening.ts";

let pass = 0, fail = 0;
const check = (name: string, ok: unknown, detail = "") => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + name + (detail ? `  [${detail}]` : "")); };
const throws = (f: () => unknown) => { try { f(); return false; } catch { return true; } };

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
const everything = (g: Game) => [...g.hand, ...g.library, ...g.battlefield, ...g.graveyard, ...g.command];

// A 99-card deck: lands, a few kinds of spell, repeats like a real one.
const deck = [...Array(36).fill("Forest"), ...Array(8).fill("Island"), ...Array.from({ length: 55 }, (_, i) => `Card ${i + 1}`)];
const kindOf = (name: string): Kind => (name === "Forest" || name === "Island" ? "land" : name.endsWith("5") ? "spell" : "permanent");

// A hand kept with no mulligans, and one kept after two, from a fixed shuffle.
const kept = keep(deal(deck, seeded(11)), []);
const keptAfterTwo = (() => {
  const rand = seeded(12);
  const second = mulligan(mulligan(deal(deck, rand), rand), rand);
  return keep(second, [0]);
})();

// ---- what a card is
{
  const kinds: [string | null | undefined, Kind][] = [
    ["Basic Land — Forest", "land"],
    ["Land — Island Swamp", "land"],
    ["Legendary Land", "land"],
    ["Artifact Land", "land"],
    ["Land Creature — Forest Dryad", "land"],
    ["Land // Land", "land"],
    ["Creature — Elf Druid", "permanent"],
    ["Legendary Creature — Naga Shaman", "permanent"],
    ["Artifact — Equipment", "permanent"],
    ["Artifact — Land", "permanent"],
    ["Enchantment — Aura", "permanent"],
    ["Legendary Planeswalker — Jace", "permanent"],
    ["Battle — Siege", "permanent"],
    ["Instant", "spell"],
    ["Sorcery", "spell"],
    ["Sorcery — Arcane", "spell"],
    ["Kindred Instant — Goblin", "spell"],
    ["Sorcery // Land", "spell"],
    ["Instant // Instant", "spell"],
    [null, "permanent"],
    [undefined, "permanent"],
    ["", "permanent"],
  ];
  for (const [line, want] of kinds) check(`${JSON.stringify(line)} is a ${want}`, cardKind(line) === want, cardKind(line));
}

check("a modal card showing its back is what its back says", cardKind("Sorcery // Land", true) === "land" && cardKind("Instant // Creature — Elf", true) === "permanent");
check("...and its front says otherwise", cardKind("Sorcery // Land", false) === "spell");
check("a card with one face is the same either way", cardKind("Basic Land — Forest", true) === "land");

// ---- the start of the game
{
  const onDraw = startGame(kept, false);
  check("on the draw, the first turn draws a card", onDraw.hand.length === kept.hand.length + 1 && onDraw.library.length === kept.library.length - 1);
  check("the card drawn is the top of the library", onDraw.hand[onDraw.hand.length - 1] === kept.library[0]);
  check("on the draw, the hand keeps its order and the new card comes last", JSON.stringify(onDraw.hand.slice(0, -1)) === JSON.stringify(kept.hand));
  const onPlay = startGame(kept, true);
  check("on the play, the first turn draws nothing", onPlay.hand.length === kept.hand.length && onPlay.library.length === kept.library.length);
  check("on the play, the hand is the kept hand", JSON.stringify(onPlay.hand) === JSON.stringify(kept.hand) && JSON.stringify(onPlay.library) === JSON.stringify(kept.library));
  for (const g of [onDraw, onPlay]) {
    check("the game starts on turn 1 with no land drops and an empty table", g.turn === 1 && g.landDrops === 0 && g.battlefield.length === 0 && g.graveyard.length === 0);
  }
  check("the game remembers who went first", onPlay.onThePlay === true && onDraw.onThePlay === false);
  check("a hand not yet kept can't start a game", throws(() => startGame(deal(deck, seeded(1)), false)));
  check("after two mulligans the game starts with six cards, seven on the draw", startGame(keptAfterTwo, true).hand.length === 6 && startGame(keptAfterTwo, false).hand.length === 7);
  check("the cards put on the bottom are still at the bottom", startGame(keptAfterTwo, true).library.length === 93);
  const sevenCards = keep(deal(deck.slice(0, 7), seeded(3)), []);
  check("on the draw with an empty library, the game starts without a draw", startGame(sevenCards, false).hand.length === 7 && startGame(sevenCards, false).turn === 1);
  check("starting leaves the kept hand alone", kept.hand.length === 7 && kept.library.length === 92);
  check("no cards are lost or made at the start", sorted(everything(onDraw)) === sorted(deck) && sorted(everything(onPlay)) === sorted(deck));
}

// ---- drawing and turns
{
  const g = startGame(kept, true);
  const d = draw(g);
  check("a draw takes the top card into the hand", d.hand.length === 8 && d.hand[7] === g.library[0] && d.library.length === 91 && d.library[0] === g.library[1]);
  check("a draw leaves the turn and the land drop alone", d.turn === 1 && d.landDrops === 0);
  check("a draw leaves the game it was given alone", g.hand.length === 7 && g.library.length === 92);

  const n = nextTurn(play(g, 0, "land"));
  check("the next turn is the next number", n.turn === 2);
  check("the next turn brings the land drop back", n.landDrops === 0);
  check("the next turn draws a card", n.library.length === 91 && n.hand.length === 7);
  check("the next turn leaves the table as it was", n.battlefield.length === 1);
  const t3 = nextTurn(nextTurn(g));
  check("two more turns are turn 3", t3.turn === 3 && t3.hand.length === 9);
  check("on the play the second turn is the first draw, so the hand is 8", nextTurn(g).hand.length === 8);

  // An empty library: nothing is drawn, and the turn still goes on.
  const empty: Game = { ...g, library: [] };
  check("an empty library can't be drawn from", !canDraw(empty) && throws(() => draw(empty)));
  const e = nextTurn(empty);
  check("a turn with an empty library draws nothing and still passes", e.turn === 2 && e.hand.length === 7);
  check("a library with a card in it can be drawn from", canDraw(g));
}

// ---- moving cards
{
  const g: Game = { hand: ["Forest", "Island", "Forest", "Card 1", "Card 5"], library: ["Card 9"], battlefield: ["Card 2"], graveyard: ["Card 3"], turn: 4, onThePlay: false, landDrops: 0, command: [], casts: 0, tapped: [] };
  const m = moveCard(g, "hand", 1, "battlefield");
  check("a card moved leaves its zone", JSON.stringify(m.hand) === JSON.stringify(["Forest", "Forest", "Card 1", "Card 5"]));
  check("a card moved arrives at the end of the other", JSON.stringify(m.battlefield) === JSON.stringify(["Card 2", "Island"]));
  check("moving a card leaves the other zones alone", m.library === g.library && m.graveyard === g.graveyard);
  check("moving a card leaves the game it was given alone", g.hand.length === 5 && g.battlefield.length === 1);
  check("moving a card doesn't touch the land drop or the turn", m.landDrops === 0 && m.turn === 4);
  const same = moveCard(g, "hand", 0, "graveyard");
  check("of two copies of a card, the one named is the one that moves", same.hand[0] === "Island" && same.hand.filter((c) => c === "Forest").length === 1);
  check("a card is taken from the place asked for, not the first of its name", moveCard(g, "hand", 2, "graveyard").hand.join() === "Forest,Island,Card 1,Card 5");
  const zones: Zone[] = ["hand", "battlefield", "graveyard"];
  for (const from of zones) for (const to of zones) {
    if (from === to) continue;
    const r = moveCard({ ...g, hand: ["a", "b"], battlefield: ["c", "d"], graveyard: ["e", "f"] }, from, 1, to);
    check(`${from} to ${to} moves one card`, r[from].length === 1 && r[to].length === 3 && r[to][2] === { hand: "b", battlefield: "d", graveyard: "f" }[from]);
  }
  check("a card can't move to its own zone", throws(() => moveCard(g, "hand", 0, "hand")));
  check("a card that isn't there can't move", throws(() => moveCard(g, "hand", 5, "graveyard")) && throws(() => moveCard(g, "hand", -1, "graveyard")) && throws(() => moveCard(g, "graveyard", 1, "hand")));
  check("a place that isn't a whole number can't move", throws(() => moveCard(g, "hand", 0.5, "graveyard")) && throws(() => moveCard(g, "hand", NaN, "graveyard")));
}

// ---- playing a card
{
  const g: Game = { hand: ["Forest", "Card 1", "Card 5", "Island"], library: ["Card 9"], battlefield: [], graveyard: [], turn: 2, onThePlay: true, landDrops: 0, command: [], casts: 0, tapped: [] };
  const land = play(g, 0, "land");
  check("a land goes to the battlefield and counts as the land drop", land.battlefield[0] === "Forest" && land.landDrops === 1 && land.hand.length === 3);
  const perm = play(g, 1, "permanent");
  check("a permanent goes to the battlefield and isn't a land drop", perm.battlefield[0] === "Card 1" && perm.landDrops === 0);
  const spell = play(g, 2, "spell");
  check("a spell goes to the graveyard and isn't a land drop", spell.graveyard[0] === "Card 5" && spell.battlefield.length === 0 && spell.landDrops === 0);
  check("playing leaves the game it was given alone", g.hand.length === 4 && g.landDrops === 0 && g.battlefield.length === 0);
  check("a card that isn't in the hand can't be played", throws(() => play(g, 4, "land")));
  check("one land is within the land drop", LAND_DROPS === 1 && !overLandDrop(land));
  const two = play(land, 2, "land");
  check("a second land is allowed", two.battlefield.length === 2 && two.landDrops === 2);
  check("and it is over the land drop", overLandDrop(two));
  check("the next turn is no longer over it", !overLandDrop(nextTurn(two)));
  // A land put onto the battlefield by other means isn't a land drop.
  const put = moveCard(g, "hand", 0, "battlefield");
  check("a land put onto the battlefield with a move doesn't use the land drop", put.landDrops === 0 && put.battlefield[0] === "Forest");
}

// ---- searching the library
{
  const g: Game = { hand: ["H1", "H2"], library: ["L0", "L1", "L2", "Forest", "L4"], battlefield: ["B1"], graveyard: ["G1"], turn: 3, onThePlay: false, landDrops: 1, command: [], casts: 0, tapped: [] };
  const toHand = takeFromLibrary(g, 1, "hand");
  check("a card taken to the hand leaves the library", toHand.library.join() === "L0,L2,Forest,L4");
  check("a card taken to the hand arrives last", toHand.hand.join() === "H1,H2,L1");
  const toField = takeFromLibrary(g, 3, "battlefield");
  check("a card taken to the battlefield arrives last", toField.battlefield.join() === "B1,Forest" && toField.library.join() === "L0,L1,L2,L4");
  check("the rest of the library keeps its order", takeFromLibrary(g, 0, "hand").library.join() === "L1,L2,Forest,L4" && takeFromLibrary(g, 4, "hand").library.join() === "L0,L1,L2,Forest");
  check("a land taken to the battlefield doesn't use the land drop", toField.landDrops === 1 && takeFromLibrary({ ...g, landDrops: 0 }, 3, "battlefield").landDrops === 0);
  check("a take leaves the other zones, the turn and the turn order alone", toHand.battlefield === g.battlefield && toHand.graveyard === g.graveyard && toHand.turn === 3 && toHand.onThePlay === false && toField.hand === g.hand && toField.graveyard === g.graveyard);
  check("a take doesn't change the game it is given", g.library.length === 5 && g.hand.length === 2 && g.battlefield.length === 1);
  check("a take returns a new game", toHand !== g);
  check("the first card is taken", takeFromLibrary(g, 0, "hand").hand.join() === "H1,H2,L0");
  check("the last card is taken", takeFromLibrary(g, 4, "battlefield").battlefield.join() === "B1,L4");
  check("a place past the end can't be taken", throws(() => takeFromLibrary(g, 5, "hand")));
  check("a negative place can't be taken", throws(() => takeFromLibrary(g, -1, "hand")));
  check("a fractional place can't be taken", throws(() => takeFromLibrary(g, 1.5, "hand")));
  check("nothing can be taken from an empty library", throws(() => takeFromLibrary({ ...g, library: [] }, 0, "hand")));
  const toYard = takeFromLibrary(g, 2, "graveyard");
  check("a card taken to the graveyard leaves the library and arrives last", toYard.library.join() === "L0,L1,Forest,L4" && toYard.graveyard.join() === "G1,L2");
  check("a take to the graveyard leaves the other zones and the land drop alone", toYard.hand === g.hand && toYard.battlefield === g.battlefield && toYard.landDrops === 1);
  check("a card can't be taken to the library or nowhere", throws(() => takeFromLibrary(g, 1, "library" as never)) && throws(() => takeFromLibrary(g, 1, "top" as never)) && throws(() => takeFromLibrary(g, 1, "" as never)));
  check("taking every card empties the library and loses none", (() => { let x = g; for (let i = 0; i < g.library.length && x.library.length > 0; i++) x = takeFromLibrary(x, 0, "hand"); return x.library.length === 0 && sorted(everything(x)) === sorted(everything(g)); })());

  const rand = seeded(5);
  const s = shuffleLibrary(g, rand);
  check("a shuffle keeps the same cards in the library", sorted(s.library) === sorted(g.library) && s.library.length === g.library.length);
  check("a shuffle leaves the other zones and the counts alone", s.hand === g.hand && s.battlefield === g.battlefield && s.graveyard === g.graveyard && s.turn === g.turn && s.landDrops === g.landDrops && s.onThePlay === g.onThePlay);
  check("a shuffle doesn't change the game it is given", g.library.join() === "L0,L1,L2,Forest,L4" && s !== g);
  check("a shuffle is the one opening.ts makes", shuffleLibrary(g, seeded(8)).library.join() === shuffled(g.library, seeded(8)).join());
  check("a shuffle changes the order", (() => { const big: Game = { ...g, library: deck.slice() }; return shuffleLibrary(big, seeded(3)).library.join() !== big.library.join(); })());
  check("an empty library shuffles to an empty one", shuffleLibrary({ ...g, library: [] }, rand).library.length === 0);
  // Every card is as likely to land in each place.
  const places = Array.from({ length: 4 }, () => new Array(4).fill(0));
  const r2 = seeded(21);
  for (let i = 0; i < 8000; i++) shuffleLibrary({ ...g, library: ["a", "b", "c", "d"] }, r2).library.forEach((card, place) => places[card.charCodeAt(0) - 97][place]++);
  check("a shuffle puts each card in each place about equally often", places.every((row) => row.every((n) => n > 1800 && n < 2200)), JSON.stringify(places));
}

// ---- searching for a card to put on top
{
  const g: Game = { hand: ["H1"], library: ["L0", "L1", "L2", "Forest", "L4", "L5", "L6"], battlefield: ["B1"], graveyard: ["G1"], turn: 3, onThePlay: false, landDrops: 1, command: [], casts: 0, tapped: [] };
  const topped = takeToTop(g, 3, seeded(4));
  check("the card taken is on top", topped.library[0] === "Forest");
  check("no card is lost or made", topped.library.length === g.library.length && sorted(topped.library) === sorted(g.library));
  check("the rest are shuffled", topped.library.slice(1).join() === shuffled(g.library.filter((c) => c !== "Forest"), seeded(4)).join());
  check("the rest aren't left in their order", (() => { const big: Game = { ...g, library: deck.slice() }; return takeToTop(big, 50, seeded(3)).library.slice(1).join() !== big.library.filter((_, i) => i !== 50).join(); })());
  check("the other zones, the turn and the land drop are left alone", topped.hand === g.hand && topped.battlefield === g.battlefield && topped.graveyard === g.graveyard && topped.turn === 3 && topped.landDrops === 1 && topped.onThePlay === false);
  check("the game it is given isn't changed", g.library.join() === "L0,L1,L2,Forest,L4,L5,L6" && topped !== g);
  check("any card can be put on top, the first and the last too", g.library.every((card, i) => takeToTop(g, i, seeded(i + 1)).library[0] === card));
  check("the card put on top is the next one drawn", draw(topped).hand.join() === "H1,Forest");
  check("a library of one card stays as it is", takeToTop({ ...g, library: ["Only"] }, 0, seeded(1)).library.join() === "Only");
  check("a place past the end can't be put on top", throws(() => takeToTop(g, 7, seeded(1))));
  check("a negative place can't be put on top", throws(() => takeToTop(g, -1, seeded(1))));
  check("a fractional place can't be put on top", throws(() => takeToTop(g, 1.5, seeded(1))));
  check("nothing can be put on top from an empty library", throws(() => takeToTop({ ...g, library: [] }, 0, seeded(1))));
}

// ---- looking at the top of the library
{
  const g: Game = { hand: ["H1", "H2"], library: ["L0", "L1", "L2", "Forest", "L4"], battlefield: ["B1"], graveyard: ["G1"], turn: 3, onThePlay: false, landDrops: 1, command: [], casts: 0, tapped: [] };
  const plan = (...steps: [number, Place][]): Look[] => steps.map(([index, to]) => ({ index, to }));
  const lib = (game: Game) => game.library.join();

  check("every card back on top, in the order it was, changes nothing", lib(arrangeTop(g, plan([0, "top"], [1, "top"], [2, "top"]))) === lib(g) && arrangeTop(g, plan([0, "top"])).hand.join() === "H1,H2");
  check("the cards that stay on top go back in plan order, the first on top", lib(arrangeTop(g, plan([2, "top"], [0, "top"], [1, "top"]))) === "L2,L0,L1,Forest,L4");
  check("a card sent to the bottom goes below the rest of the library", lib(arrangeTop(g, plan([0, "bottom"], [1, "top"], [2, "top"]))) === "L1,L2,Forest,L4,L0");
  check("cards sent to the bottom go in plan order, the last at the very bottom", lib(arrangeTop(g, plan([1, "bottom"], [0, "bottom"]))) === "L2,Forest,L4,L1,L0");
  check("the rest of the library, below the cards looked at, keeps its order", lib(arrangeTop(g, plan([0, "bottom"]))) === "L1,L2,Forest,L4,L0");
  check("cards sent to a zone arrive last in it, in plan order", (() => {
    const x = arrangeTop(g, plan([2, "hand"], [0, "hand"], [1, "graveyard"]));
    return x.hand.join() === "H1,H2,L2,L0" && x.graveyard.join() === "G1,L1" && lib(x) === "Forest,L4";
  })());
  check("a dig: some to the hand, one to each zone, one to the bottom", (() => {
    const x = arrangeTop(g, plan([0, "hand"], [1, "graveyard"], [2, "bottom"], [3, "battlefield"]));
    return x.hand.join() === "H1,H2,L0" && x.graveyard.join() === "G1,L1" && x.battlefield.join() === "B1,Forest" && lib(x) === "L4,L2";
  })());
  check("a surveil: some to the graveyard, the rest on top in the order chosen", (() => {
    const x = arrangeTop(g, plan([1, "top"], [0, "graveyard"], [2, "top"]));
    return lib(x) === "L1,L2,Forest,L4" && x.graveyard.join() === "G1,L0";
  })());
  check("all the cards of the library can be looked at", (() => {
    const x = arrangeTop(g, plan([4, "hand"], [3, "bottom"], [2, "top"], [1, "graveyard"], [0, "battlefield"]));
    return x.hand.join() === "H1,H2,L4" && lib(x) === "L2,Forest" && x.graveyard.join() === "G1,L1" && x.battlefield.join() === "B1,L0";
  })());
  check("a library of one card can be looked at", lib(arrangeTop({ ...g, library: ["Only"] }, plan([0, "bottom"]))) === "Only" && arrangeTop({ ...g, library: ["Only"] }, plan([0, "hand"])).library.length === 0);
  check("a land put onto the battlefield from the top doesn't use the land drop", arrangeTop({ ...g, landDrops: 0 }, plan([3, "battlefield"], [0, "top"], [1, "top"], [2, "top"])).landDrops === 0);
  check("a look leaves the turn, the land drop and the turn order alone", (() => { const x = arrangeTop(g, plan([0, "hand"], [1, "bottom"])); return x.turn === 3 && x.landDrops === 1 && x.onThePlay === false; })());
  check("a look doesn't change the game it is given", (() => { arrangeTop(g, plan([0, "hand"], [1, "graveyard"], [2, "bottom"])); return lib(g) === "L0,L1,L2,Forest,L4" && g.hand.join() === "H1,H2" && g.graveyard.join() === "G1" && g.battlefield.join() === "B1"; })());
  check("a look returns a new game", arrangeTop(g, plan([0, "top"])) !== g);
  check("a look loses and makes no card", (() => { const x = arrangeTop(g, plan([3, "hand"], [0, "bottom"], [2, "graveyard"], [1, "top"])); return sorted(everything(x)) === sorted(everything(g)); })());
  check("a look at nothing is refused", throws(() => arrangeTop(g, [])));
  check("a look at more cards than the library has is refused", throws(() => arrangeTop(g, plan([0, "top"], [1, "top"], [2, "top"], [3, "top"], [4, "top"], [5, "top"]))));
  check("a look at an empty library is refused", throws(() => arrangeTop({ ...g, library: [] }, plan([0, "top"]))));
  check("a plan that names a card twice is refused", throws(() => arrangeTop(g, plan([0, "top"], [0, "hand"]))));
  check("a plan that leaves out one of the cards is refused", throws(() => arrangeTop(g, plan([0, "top"], [2, "top"]))));
  check("a plan that names a card below the ones looked at is refused", throws(() => arrangeTop(g, plan([0, "top"], [1, "top"], [3, "top"]))));
  check("a negative or fractional place is refused", throws(() => arrangeTop(g, plan([-1, "top"]))) && throws(() => arrangeTop(g, plan([0.5, "top"]))));
  check("a card can't be sent anywhere else", throws(() => arrangeTop(g, plan([0, "exile" as never]))) && throws(() => arrangeTop(g, plan([0, "library" as never]))));
  check("a refused plan changes nothing", (() => { try { arrangeTop(g, plan([0, "hand"], [0, "top"])); } catch { /* refused */ } return lib(g) === "L0,L1,L2,Forest,L4" && g.hand.length === 2; })());
  check("every place a card can go is one the plan accepts", PLACES.length === 5 && PLACES.every((to) => !throws(() => arrangeTop(g, plan([0, to])))));

  // Random plans: the cards looked at are the ones that move, and nothing else.
  const rand = seeded(31);
  let ok = true, why = "";
  for (let run = 0; run < 400 && ok; run++) {
    const big: Game = { hand: ["h"], library: Array.from({ length: 12 }, (_, i) => `c${i}`), battlefield: ["b"], graveyard: ["g"], turn: 2, onThePlay: true, landDrops: 0, command: [], casts: 0, tapped: [] };
    const n = 1 + Math.floor(rand() * 12);
    const order = shuffled(Array.from({ length: n }, (_, i) => i), rand);
    const steps = order.map((index) => ({ index, to: PLACES[Math.floor(rand() * PLACES.length)] }));
    const x = arrangeTop(big, steps);
    const sent = (to: Place) => steps.filter((s) => s.to === to).map((s) => big.library[s.index]);
    if (sorted(everything(x)) !== sorted(everything(big))) { ok = false; why = "cards changed"; }
    else if (x.library.join() !== [...sent("top"), ...big.library.slice(n), ...sent("bottom")].join()) { ok = false; why = `library ${x.library.join()}`; }
    else if (x.hand.join() !== ["h", ...sent("hand")].join() || x.graveyard.join() !== ["g", ...sent("graveyard")].join() || x.battlefield.join() !== ["b", ...sent("battlefield")].join()) { ok = false; why = "a zone"; }
    else if (x.library.length !== big.library.length - sent("hand").length - sent("graveyard").length - sent("battlefield").length) { ok = false; why = "count"; }
  }
  check("400 random plans move only the cards looked at, to where the plan says", ok, why);
}

// ---- putting a card back on the library
{
  const g: Game = { hand: ["X", "Y", "X"], library: ["L0", "L1"], battlefield: ["B1", "B2"], graveyard: ["G1"], turn: 3, onThePlay: false, landDrops: 1, command: [], casts: 0, tapped: [] };
  const top = putOnLibrary(g, "hand", 1, "top");
  check("a card put on top becomes the top of the library", top.library.join() === "Y,L0,L1" && top.hand.join() === "X,X");
  const bottom = putOnLibrary(g, "hand", 0, "bottom");
  check("a card put on the bottom becomes the last of the library", bottom.library.join() === "L0,L1,X" && bottom.hand.join() === "Y,X");
  check("the card at the place is the one that moves, not the first of that name", putOnLibrary(g, "hand", 2, "top").hand.join() === "X,Y");
  check("a card put on top is the next one drawn", draw(top).hand.join() === "X,X,Y");
  check("a card can come from the battlefield or the graveyard", putOnLibrary(g, "battlefield", 1, "top").library.join() === "B2,L0,L1" && putOnLibrary(g, "graveyard", 0, "bottom").library.join() === "L0,L1,G1" && putOnLibrary(g, "graveyard", 0, "bottom").graveyard.length === 0);
  check("a card can go onto an empty library", putOnLibrary({ ...g, library: [] }, "hand", 0, "top").library.join() === "X" && putOnLibrary({ ...g, library: [] }, "hand", 0, "bottom").library.join() === "X");
  check("the other zones, the turn and the land drop are left alone", top.battlefield.join() === "B1,B2" && top.graveyard.join() === "G1" && top.turn === 3 && top.landDrops === 1);
  check("the game it is given isn't changed", g.hand.join() === "X,Y,X" && g.library.join() === "L0,L1");
  check("no card is lost or made", sorted(everything(top)) === sorted(everything(g)) && sorted(everything(bottom)) === sorted(everything(g)));
  check("a place past the end, a negative one and a fractional one are refused", throws(() => putOnLibrary(g, "hand", 3, "top")) && throws(() => putOnLibrary(g, "hand", -1, "top")) && throws(() => putOnLibrary(g, "hand", 0.5, "top")));
  check("a card can only go on the top or the bottom", throws(() => putOnLibrary(g, "hand", 0, "middle" as never)));
  check("a card can't come from the library itself", throws(() => putOnLibrary(g, "library" as never, 0, "top")));
  check("Brainstorm: draw three, put two back", (() => {
    let x: Game = { ...g, hand: ["A"], library: ["D1", "D2", "D3", "D4"] };
    for (let i = 0; i < 3; i++) x = draw(x);
    x = putOnLibrary(x, "hand", 1, "top");
    x = putOnLibrary(x, "hand", 1, "top");
    return x.hand.join() === "A,D3" && x.library.join() === "D2,D1,D4" && sorted(everything(x)) === sorted(["A", "D1", "D2", "D3", "D4", "B1", "B2", "G1"]);
  })());
}

// ---- reading the table
{
  const g: Game = { hand: [], library: [], battlefield: ["Forest", "Card 1", "Island", "Card 5", "Forest"], graveyard: [], turn: 1, onThePlay: true, landDrops: 0, command: [], casts: 0, tapped: [] };
  check("the lands on the battlefield, by place", battlefieldOf(g, "land", kindOf).join() === "0,2,4");
  check("the permanents on the battlefield, by place", battlefieldOf(g, "permanent", kindOf).join() === "1");
  check("a kind with none is an empty list", battlefieldOf(g, "spell", () => "land").length === 0 && battlefieldOf({ ...g, battlefield: [] }, "land", kindOf).length === 0);
  const makes: Record<string, string[]> = { Forest: ["G"], Island: ["U"], "Card 1": [] };
  check("the colors made, in WUBRG order, once each", colorsOnBattlefield(g, (n) => makes[n]).join() === "U,G");
  check("a card that makes nothing adds no color", colorsOnBattlefield({ ...g, battlefield: ["Card 1"] }, (n) => makes[n]).length === 0);
  check("a card the page doesn't know adds no color", colorsOnBattlefield({ ...g, battlefield: ["Mystery"] }, (n) => makes[n]).length === 0);
  check("colorless comes last", colorsOnBattlefield({ ...g, battlefield: ["Wastes", "Forest", "Plains"] }, (n) => ({ Wastes: ["C"], Forest: ["G"], Plains: ["W"] } as Record<string, string[]>)[n]).join() === "W,G,C");
  check("a battlefield with nothing on it makes no color", colorsOnBattlefield({ ...g, battlefield: [] }, () => ["G"]).length === 0);
}

// ---- whole games: whatever is done, no card is lost or made, and the counts stay straight
{
  const rand = seeded(99);
  let ok = true, why = "";
  for (let game = 0; game < 300 && ok; game++) {
    let opening = deal(deck, rand);
    const mulls = Math.floor(rand() * 4);
    for (let i = 0; i < mulls; i++) opening = mulligan(opening, rand);
    const need = Math.max(0, opening.mulligans - 1);
    opening = keep(opening, Array.from({ length: need }, (_, i) => i));
    let g = startGame(opening, rand() < 0.5, "Boss");
    let turns = 1, lands = 0, casts = 0;
    for (let step = 0; step < 60 && ok; step++) {
      const r = rand();
      const before = g;
      if (r < 0.3 && g.hand.length > 0) {
        const i = Math.floor(rand() * g.hand.length);
        const kind = kindOf(g.hand[i]);
        if (kind === "land") lands++;
        g = play(g, i, kind);
      } else if (r < 0.5) {
        g = nextTurn(g); turns++; lands = 0;
      } else if (r < 0.6 && canDraw(g)) {
        g = draw(g);
      } else if (r < 0.68 && g.library.length > 0) {
        g = takeFromLibrary(g, Math.floor(rand() * g.library.length), (["hand", "battlefield", "graveyard"] as const)[Math.floor(rand() * 3)]);
      } else if (r < 0.7 && g.library.length > 0) {
        g = takeToTop(g, Math.floor(rand() * g.library.length), rand);
      } else if (r < 0.72) {
        g = shuffleLibrary(g, rand);
      } else if (r < 0.77 && g.library.length > 0) {
        const n = 1 + Math.floor(rand() * Math.min(g.library.length, 8));
        g = arrangeTop(g, shuffled(Array.from({ length: n }, (_, i) => i), rand).map((index) => ({ index, to: PLACES[Math.floor(rand() * PLACES.length)] })));
      } else if (r < 0.82) {
        const from = (["hand", "battlefield", "graveyard"] as const)[Math.floor(rand() * 3)];
        if (g[from].length === 0) continue;
        g = putOnLibrary(g, from, Math.floor(rand() * g[from].length), rand() < 0.5 ? "top" : "bottom");
      } else if (r < 0.85 && g.battlefield.length > 0) {
        g = toggleTapped(g, Math.floor(rand() * g.battlefield.length));
      } else if (r < 0.87 && g.command.length > 0) {
        g = castCommander(g, "permanent"); casts++;
      } else if (r < 0.92) {
        const from = (["hand", "battlefield", "graveyard"] as const).find((zone) => g[zone].includes("Boss"));
        if (!from) continue;
        g = moveCard(g, from, g[from].indexOf("Boss"), "command");
      } else {
        const zones: Zone[] = ["hand", "battlefield", "graveyard"];
        const from = zones[Math.floor(rand() * 3)];
        if (g[from].length === 0) continue;
        let to = zones[Math.floor(rand() * 3)];
        if (to === from) to = zones[(zones.indexOf(from) + 1) % 3];
        g = moveCard(g, from, Math.floor(rand() * g[from].length), to);
      }
      if (sorted(everything(g)) !== sorted([...deck, "Boss"])) { ok = false; why = "cards changed"; }
      else if (g.casts !== casts) { ok = false; why = `casts ${g.casts} vs ${casts}`; }
      else if (new Set(g.tapped).size !== g.tapped.length || g.tapped.some((i) => i < 0 || i >= g.battlefield.length)) { ok = false; why = `tapped ${g.tapped} of ${g.battlefield.length}`; }
      else if (g.turn !== turns) { ok = false; why = `turn ${g.turn} vs ${turns}`; }
      else if (g.landDrops !== lands) { ok = false; why = `land drops ${g.landDrops} vs ${lands}`; }
      else if (before === g) { ok = false; why = "the game wasn't replaced"; }
    }
  }
  check("300 random games never lose or make a card, and the turn and land drop stay right", ok, why);
}

// ---- the commander
{
  const start = startGame(kept, true, "Boss");
  check("the commander starts in the command zone, never cast", start.command.join() === "Boss" && start.casts === 0 && commanderTax(start) === 0);
  check("a deck with no commander has an empty command zone", startGame(kept, true).command.length === 0 && startGame(kept, true, null).command.length === 0);
  check("starting on the draw leaves the commander where it is", startGame(kept, false, "Boss").command.join() === "Boss");
  const out = castCommander(start, "permanent");
  check("casting puts the commander onto the battlefield", out.battlefield.join() === "Boss" && out.command.length === 0);
  check("...and counts the cast, so the next one costs 2 more", out.casts === 1 && commanderTax(out) === 2);
  check("...without using the land drop or touching the hand", out.landDrops === 0 && out.hand.join() === start.hand.join());
  check("a commander cast as a spell goes to the graveyard", castCommander(start, "spell").graveyard.join() === "Boss" && castCommander(start, "spell").casts === 1);
  check("the commander can't be cast when it isn't in the command zone", throws(() => castCommander(out, "permanent")));
  const back = moveCard(out, "battlefield", 0, "command");
  check("sending it back doesn't change the tax", back.command.join() === "Boss" && back.battlefield.length === 0 && commanderTax(back) === 2);
  check("each cast from the command zone adds 2", commanderTax(castCommander(back, "permanent")) === 4);
  check("it can come back from the hand and the graveyard", (["hand", "graveyard"] as const).every((zone) => moveCard(moveCard(out, "battlefield", 0, zone), zone, moveCard(out, "battlefield", 0, zone)[zone].indexOf("Boss"), "command").command.join() === "Boss"));
  const inHand = moveCard(out, "battlefield", 0, "hand");
  const replayed = play(inHand, inHand.hand.indexOf("Boss"), "permanent");
  check("cast from the hand, it doesn't count", replayed.battlefield.join() === "Boss" && replayed.casts === 1);
  check("the command zone can't be put on the library", throws(() => putOnLibrary(start, "command", 0, "top")));
  check("turns, draws and shuffles leave the commander and the count", [nextTurn(back), draw(back), shuffleLibrary(back, seeded(2))].every((g) => g.command.join() === "Boss" && g.casts === 1));
}

// ---- tapping
{
  const g: Game = { hand: ["H"], library: ["L0", "L1", "L2"], battlefield: ["A", "B", "C", "D"], graveyard: ["G"], turn: 3, onThePlay: false, landDrops: 0, command: ["Boss"], casts: 0, tapped: [] };
  const two = toggleTapped(toggleTapped(g, 1), 3);
  const names = (x: Game) => x.tapped.map((i) => x.battlefield[i]).sort().join();
  check("a game starts with nothing tapped", startGame(kept, true).tapped.length === 0);
  check("tapping taps the card at that place", names(two) === "B,D");
  check("tapping it again untaps it", names(toggleTapped(two, 1)) === "D");
  check("only a place on the battlefield can be tapped", [-1, 4, 0.5, NaN].every((i) => throws(() => toggleTapped(g, i))));
  check("a card leaving moves no tap onto another card", (["hand", "graveyard"] as const).every((to) => names(moveCard(two, "battlefield", 0, to)) === "B,D" && names(moveCard(two, "battlefield", 2, to)) === "B,D"));
  check("a tapped card that leaves takes its tap with it", names(moveCard(two, "battlefield", 1, "graveyard")) === "D" && names(moveCard(two, "battlefield", 3, "hand")) === "B");
  check("...also when it goes to the library", names(putOnLibrary(two, "battlefield", 1, "top")) === "D" && names(putOnLibrary(two, "battlefield", 0, "bottom")) === "B,D");
  check("a card arrives untapped", [moveCard(two, "hand", 0, "battlefield"), takeFromLibrary(two, 0, "battlefield"), arrangeTop(two, [{ index: 0, to: "battlefield" }]), castCommander(two, "permanent")].every((x) => x.battlefield.length === 5 && names(x) === "B,D"));
  check("a card that left and came back is untapped", names(moveCard(moveCard(two, "battlefield", 1, "hand"), "hand", 1, "battlefield")) === "D");
  check("moves elsewhere leave the taps", [moveCard(two, "hand", 0, "graveyard"), putOnLibrary(two, "graveyard", 0, "top"), draw(two), shuffleLibrary(two, seeded(4))].every((x) => names(x) === "B,D"));
  check("the next turn untaps everything", nextTurn(two).tapped.length === 0);
  check("two cards of a name are tapped one at a time", toggleTapped({ ...g, battlefield: ["Forest", "Forest"] }, 1).tapped.join() === "1");
}

// ---- double-faced cards: which of them still show their back after a move
{
  const table: Game = { hand: ["Modal", "Changer", "Forest"], library: ["Deep", "Forest"], battlefield: ["Field"], graveyard: ["Ghost"], turn: 3, onThePlay: false, landDrops: 0, command: [], casts: 0, tapped: [] };
  const modal = (name: string) => name === "Modal" || name === "Ghost" || name === "Deep";
  const after = (turned: string[], next: Game) => turnedAfter(turned, table, next, modal).join();
  const all = ["Modal", "Changer", "Deep", "Field", "Ghost", "Commander"];
  check("a move that leaves a card where it is leaves its side", after(all, table) === all.join(), after(all, table));
  const waiting: Game = { ...table, command: ["Modal"], hand: [] };
  const cast = (turned: string[], kind: Kind) => turnedAfter(turned, waiting, castCommander(waiting, kind), modal).join();
  check("a modal commander cast on its back stays on it", cast(["Modal"], "permanent") === "Modal");
  check("...but cast as a spell it goes to the graveyard front side up", cast(["Modal"], "spell") === "");
  const other: Game = { ...waiting, command: ["Changer"] };
  check("a transforming commander shown its back arrives front side up", turnedAfter(["Changer"], other, castCommander(other, "permanent"), modal).length === 0);
  check("a commander in the command zone keeps its side through a turn", turnedAfter(["Changer"], other, nextTurn(other), modal).join() === "Changer");
  const onField: Game = { ...table, battlefield: ["Field"], command: [] };
  check("a commander sent back to the command zone is front side up", turnedAfter(["Field"], onField, moveCard(onField, "battlefield", 0, "command"), modal).length === 0);
  check("a modal card played from the hand stays on the side played", after(["Modal"], play(table, 0, "land")) === "Modal");
  check("...also when put onto the battlefield without being played", after(["Modal"], moveCard(table, "hand", 0, "battlefield")) === "Modal");
  check("...but a modal spell goes to the graveyard front side up", after(["Modal"], play(table, 0, "spell")) === "");
  check("a transforming card shown its back in hand arrives front side up", after(["Changer"], play(table, 1, "permanent")) === "");
  check("a card that leaves the battlefield is front side up again", ["hand", "graveyard"].every((to) => after(["Field"], moveCard(table, "battlefield", 0, to as Zone)) === ""));
  check("...also when it goes to the library", after(["Field"], putOnLibrary(table, "battlefield", 0, "top")) === "");
  check("a card from the graveyard arrives on the battlefield front side up, modal or not", after(["Ghost"], moveCard(table, "graveyard", 0, "battlefield")) === "");
  check("a card taken from the library arrives front side up", (["hand", "battlefield", "graveyard"] as const).every((to) => after(["Deep"], takeFromLibrary(table, 0, to)) === ""));
  check("a card drawn is front side up", after(["Deep"], draw(table)) === "");
  check("a shuffle leaves a library card as it is, and the battlefield's", after(["Deep", "Field"], shuffleLibrary(table, seeded(3))) === "Deep,Field");
  check("a transformed permanent stays so through turns", after(["Field"], nextTurn(nextTurn(table))) === "Field");
}

console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail === 0 ? 0 : 1);
