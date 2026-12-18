/**
 * Tests for the state of a look at the top of the library (frontend/src/look.ts): the rows the panel shows, how
 * they are resized, reordered and sent places, and the lines that say what will happen and what did. It is plain
 * TypeScript, so Node runs it as it is (Node 22.18 or later; on 22.6 to 22.17 add --experimental-strip-types).
 * Run with
 *
 *     node tests/test_look.ts
 */

import { arrangeTop, PLACES } from "../frontend/src/game.ts";
import type { Game, Place } from "../frontend/src/game.ts";
import { clampCount, isUntouched, lookNote, moveRow, resizeLook, setPlace, startLook, summarize } from "../frontend/src/look.ts";
import type { LookRow } from "../frontend/src/look.ts";

let pass = 0, fail = 0;
const check = (name: string, ok: unknown, detail = "") => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + name + (detail ? `  [${detail}]` : "")); };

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
// Rows written as "0t 1h": the card's place in the library, then t top, b bottom, h hand, f battlefield, g graveyard.
const LETTER: Record<Place, string> = { top: "t", bottom: "b", hand: "h", battlefield: "f", graveyard: "g" };
const show = (rows: LookRow[]) => rows.map((r) => `${r.index}${LETTER[r.to]}`).join(" ");
const rowsOf = (spec: string): LookRow[] => spec.split(" ").map((s) => ({ index: Number(s.slice(0, -1)), to: PLACES.find((p) => LETTER[p] === s.slice(-1)) as Place }));

// ---- how many cards
check("a count is kept as it is when it fits", clampCount(3, 91) === 3 && clampCount(1, 91) === 1 && clampCount(91, 91) === 91);
check("a count of nothing or less is one card", clampCount(0, 91) === 1 && clampCount(-4, 91) === 1);
check("a count past the library is the whole library", clampCount(100, 91) === 91 && clampCount(5, 3) === 3);
check("a fraction is cut to a whole number", clampCount(2.9, 10) === 2 && clampCount(0.4, 10) === 1);
check("something that isn't a number is one card", clampCount(NaN, 10) === 1 && clampCount(Infinity, 10) === 1 && clampCount(-Infinity, 10) === 1);
check("a library of one card allows only one", clampCount(7, 1) === 1);

// ---- the rows when the panel opens
check("a look starts with the top cards, each staying on top, in order", show(startLook(3)) === "0t 1t 2t");
check("a look at one card is one row", show(startLook(1)) === "0t");
check("a fresh look is untouched", isUntouched(startLook(4)));

// ---- more or fewer cards
{
  const arranged = rowsOf("2h 0b 1t");
  check("fewer cards drops the deepest and keeps the rest as arranged", show(resizeLook(arranged, 2)) === "0b 1t");
  check("fewer cards down to one", show(resizeLook(arranged, 1)) === "0b");
  check("more cards adds the next ones, staying on top, at the end", show(resizeLook(arranged, 5)) === "2h 0b 1t 3t 4t");
  check("the same count changes nothing", show(resizeLook(arranged, 3)) === show(arranged));
  check("fewer and then more starts the dropped cards afresh", show(resizeLook(resizeLook(rowsOf("0h 1g 2b"), 1), 3)) === "0h 1t 2t");
  check("resizing doesn't change the rows it is given", (() => { resizeLook(arranged, 1); return show(arranged) === "2h 0b 1t"; })());
  check("a fresh look resized is a fresh look", isUntouched(resizeLook(startLook(2), 6)) && isUntouched(resizeLook(startLook(6), 2)));
}

// ---- sending a card somewhere
{
  const rows = startLook(3);
  const next = setPlace(rows, 1, "graveyard");
  check("a card is sent where it is told", show(next) === "0t 1g 2t");
  check("the others stay", next[0] === rows[0] && next[2] === rows[2]);
  check("the rows it is given aren't changed", show(rows) === "0t 1t 2t");
  check("a card can be sent back on top", show(setPlace(next, 1, "top")) === "0t 1t 2t" && isUntouched(setPlace(next, 1, "top")));
  check("a row that isn't there changes nothing", show(setPlace(rows, 5, "hand")) === "0t 1t 2t" && show(setPlace(rows, -1, "hand")) === "0t 1t 2t");
  check("any place can be chosen", PLACES.every((to) => setPlace(rows, 0, to)[0].to === to));
}

// ---- reordering
{
  const rows = rowsOf("0t 1h 2b");
  check("a row moves down one place, with where it goes", show(moveRow(rows, 0, 1)) === "1h 0t 2b");
  check("a row moves up one place", show(moveRow(rows, 2, -1)) === "0t 2b 1h");
  check("the top row can't go up, and the same list comes back", moveRow(rows, 0, -1) === rows);
  check("the last row can't go down, and the same list comes back", moveRow(rows, 2, 1) === rows);
  check("a row that isn't there can't move", moveRow(rows, 3, -1) === rows && moveRow(rows, -1, 1) === rows);
  check("the rows it is given aren't changed", (() => { moveRow(rows, 1, 1); return show(rows) === "0t 1h 2b"; })());
  check("moving a row down and up again is where it started", isUntouched(moveRow(moveRow(startLook(3), 1, 1), 2, -1)));
  check("a reordered look isn't untouched", !isUntouched(moveRow(startLook(3), 0, 1)));
  check("a look where a card goes somewhere isn't untouched", !isUntouched(setPlace(startLook(3), 2, "bottom")));
  const one = startLook(1);
  check("one card on its own can't be reordered", moveRow(one, 0, 1) === one && moveRow(one, 0, -1) === one);
}

// ---- the line under the list
check("nothing sent anywhere", summarize(startLook(3)) === "3 stay on top");
check("one card staying is worded for one", summarize(startLook(1)) === "1 stays on top");
check("each place, in the order top, bottom, hand, battlefield, graveyard", summarize(rowsOf("0g 1f 2h 3b 4t")) === "1 stays on top, 1 to the bottom, 1 to your hand, 1 onto the battlefield, 1 to the graveyard");
check("a mix says each place once", summarize(rowsOf("0t 1b 2h 3g 4t 5b")) === "2 stay on top, 2 to the bottom, 1 to your hand, 1 to the graveyard");
check("the battlefield is worded as onto", summarize(rowsOf("0f 1t")) === "1 stays on top, 1 onto the battlefield");
check("a place nobody goes to is left out", !summarize(rowsOf("0h 1h")).includes("top") && summarize(rowsOf("0h 1h")) === "2 to your hand");
check("no rows say nothing", summarize([]) === "");

// ---- the line that says what happened
{
  const names = ["Sol Ring", "Forest", "Forest", "Island", "Brainstorm", "Swords", "Opt", "Ponder"];
  const nameOf = (i: number) => names[i];
  check("a card sent to the hand is named", lookNote(rowsOf("0h 1t"), nameOf) === "Looked at the top 2: Sol Ring to your hand, 1 back on top.");
  check("a card to each other place is named", lookNote(rowsOf("0b 1g 3f"), nameOf) === "Looked at the top 3: Sol Ring to the bottom, Forest to the graveyard, Island onto the battlefield.");
  check("two of a name in the same place are counted", lookNote(rowsOf("1h 2h"), nameOf) === "Looked at the top 2: Forest ×2 to your hand.");
  check("the same name in two places is named in each", lookNote(rowsOf("1h 2g"), nameOf) === "Looked at the top 2: Forest to your hand, Forest to the graveyard.");
  check("the same name sent to the bottom and the battlefield is named in each", lookNote(rowsOf("1b 2f"), nameOf) === "Looked at the top 2: Forest to the bottom, Forest onto the battlefield.");
  check("cards that all stay are counted, in order", lookNote(startLook(3), nameOf) === "Looked at the top 3: 3 back on top.");
  check("cards that stay in another order say so", lookNote(rowsOf("1t 0t 2t"), nameOf) === "Looked at the top 3: 3 back on top in a new order.");
  check("cards that stay after others left, still in order, don't say so", lookNote(rowsOf("0h 1t 2t"), nameOf) === "Looked at the top 3: Sol Ring to your hand, 2 back on top.");
  check("cards that stay with another between them sent away, in a new order, say so", lookNote(rowsOf("2t 1h 0t"), nameOf).endsWith("2 back on top in a new order."));
  check("more different moves than the limit are counted", lookNote(rowsOf("0h 1h 3h 4h 5h 6h"), nameOf) === "Looked at the top 6: 6 cards moved.");
  check("a limit that is met is still named", lookNote(rowsOf("0h 3h 4h 5h 6h"), nameOf) === "Looked at the top 5: Sol Ring to your hand, Island to your hand, Brainstorm to your hand, Swords to your hand, Opt to your hand.");
  check("the limit can be set", lookNote(rowsOf("0h 3h"), nameOf, 1) === "Looked at the top 2: 2 cards moved.");
  check("cards moved are counted by card, not by kind of move", lookNote(rowsOf("0h 1h 2h 3h 4h 5h 6h"), nameOf) === "Looked at the top 7: 7 cards moved.");
  check("a reorder is noticed past the first pair", lookNote(rowsOf("0t 2t 1t"), nameOf) === "Looked at the top 3: 3 back on top in a new order.");
  check("cards that stay in order with gaps don't say a new order", lookNote(rowsOf("0t 2t 4t"), nameOf) === "Looked at the top 3: 3 back on top.");
}

// ---- whatever is done, the rows stay one for each of the cards, and applying them loses nothing
{
  const rand = seeded(77);
  let ok = true, why = "";
  for (let run = 0; run < 500 && ok; run++) {
    const size = 1 + Math.floor(rand() * 20);
    let rows = startLook(clampCount(1 + Math.floor(rand() * 8), size));
    for (let step = 0; step < 25 && ok; step++) {
      const r = rand();
      if (r < 0.3) rows = setPlace(rows, Math.floor(rand() * rows.length), PLACES[Math.floor(rand() * PLACES.length)]);
      else if (r < 0.6) rows = moveRow(rows, Math.floor(rand() * rows.length), rand() < 0.5 ? -1 : 1);
      else rows = resizeLook(rows, clampCount(1 + Math.floor(rand() * 12), size));
      const indexes = rows.map((row) => row.index).sort((a, b) => a - b);
      if (indexes.some((index, i) => index !== i)) { ok = false; why = `indexes ${indexes.join()}`; }
      else if (rows.some((row) => !PLACES.includes(row.to))) { ok = false; why = "a place"; }
    }
    if (!ok) break;
    const game: Game = { hand: [], library: Array.from({ length: size }, (_, i) => `c${i}`), battlefield: [], graveyard: [], turn: 1, onThePlay: true, landDrops: 0 };
    try {
      const after = arrangeTop(game, rows);
      const all = [...after.hand, ...after.library, ...after.battlefield, ...after.graveyard].sort().join();
      if (all !== game.library.slice().sort().join()) { ok = false; why = "cards changed"; }
      else if (lookNote(rows, (i) => game.library[i]).length === 0 || summarize(rows).length === 0) { ok = false; why = "no text"; }
    } catch (err) { ok = false; why = `the rules refused the rows: ${err}`; }
  }
  check("500 random sequences of moves keep the rows valid for arrangeTop, which loses no card", ok, why);
}

console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail === 0 ? 0 : 1);
