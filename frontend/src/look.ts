// The state of a look at the top of the library while the panel is open (ArenaTable.tsx shows it): one row for each
// card looked at, in the order the cards will go, and where each one goes. The rules that apply it are `arrangeTop` in
// game.ts. This file holds what the panel does to the rows before that, apart from the page so it can be tested.

import type { Look, Place } from "./game";

export type LookRow = Look;

const PLACE_ORDER: readonly Place[] = ["top", "bottom", "hand", "battlefield", "graveyard"];

// How many cards to look at: a whole number from 1 to the size of the library. Anything else, such as a half-typed
// number, becomes the nearest one that is allowed.
export function clampCount(value: number, size: number): number {
  const whole = Number.isFinite(value) ? Math.trunc(value) : 1;
  return Math.max(1, Math.min(whole, size));
}

// The rows when the panel opens: the top `count` cards, every one staying on top, in the order they are in.
export function startLook(count: number): LookRow[] {
  return Array.from({ length: count }, (_, index) => ({ index, to: "top" as Place }));
}

// Looks at more or fewer cards. Fewer drops the deepest cards and keeps the rest as they were arranged; more adds the
// next cards, staying on top, at the end of the rows.
export function resizeLook(rows: LookRow[], count: number): LookRow[] {
  const kept = rows.filter((row) => row.index < count);
  for (let index = kept.length; index < count; index++) kept.push({ index, to: "top" });
  return kept;
}

// Sends the card in row `at` somewhere.
export function setPlace(rows: LookRow[], at: number, to: Place): LookRow[] {
  return rows.map((row, i) => (i === at ? { ...row, to } : row));
}

// Moves the row `at` one place up (-1) or down (1) the list. At the ends it stays, and the same list comes back.
export function moveRow(rows: LookRow[], at: number, by: -1 | 1): LookRow[] {
  const other = at + by;
  if (at < 0 || at >= rows.length || other < 0 || other >= rows.length) return rows;
  const next = [...rows];
  [next[at], next[other]] = [next[other], next[at]];
  return next;
}

// Whether the rows are as they started, so that finishing would change nothing.
export function isUntouched(rows: LookRow[]): boolean {
  return rows.every((row, i) => row.to === "top" && row.index === i);
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

// What the rows will do, for the line under the list: "2 stay on top, 1 to your hand".
export function summarize(rows: LookRow[]): string {
  const count = (to: Place) => rows.filter((row) => row.to === to).length;
  const words: Record<Place, (n: number) => string> = {
    top: (n) => `${n} ${plural(n, "stays", "stay")} on top`,
    bottom: (n) => `${n} to the bottom`,
    hand: (n) => `${n} to your hand`,
    battlefield: (n) => `${n} onto the battlefield`,
    graveyard: (n) => `${n} to the graveyard`,
  };
  return PLACE_ORDER.filter((to) => count(to) > 0).map((to) => words[to](count(to))).join(", ");
}

const WHERE: Record<Exclude<Place, "top">, string> = {
  bottom: "to the bottom",
  hand: "to your hand",
  battlefield: "onto the battlefield",
  graveyard: "to the graveyard",
};

// What happened, for the line under the turn bar: "Looked at the top 5: Sol Ring to your hand, Forest ×2 to the
// graveyard, 2 back on top." `nameOf` gives the card at a place of the library. More than `max` different moves are
// counted instead of named.
export function lookNote(rows: LookRow[], nameOf: (index: number) => string, max = 5): string {
  const moved = rows.filter((row) => row.to !== "top");
  const groups = new Map<string, { name: string; to: Exclude<Place, "top">; n: number }>();
  for (const row of moved) {
    const name = nameOf(row.index);
    const key = `${row.to}|${name}`;
    const group = groups.get(key);
    if (group) group.n++;
    else groups.set(key, { name, to: row.to as Exclude<Place, "top">, n: 1 });
  }
  const parts =
    groups.size > max
      ? [`${moved.length} cards moved`]
      : [...groups.values()].map((g) => `${g.name}${g.n > 1 ? ` ×${g.n}` : ""} ${WHERE[g.to]}`);
  const staying = rows.filter((row) => row.to === "top").map((row) => row.index);
  if (staying.length > 0) {
    const reordered = staying.some((index, i) => i > 0 && index < staying[i - 1]);
    parts.push(`${staying.length} back on top${reordered ? " in a new order" : ""}`);
  }
  return `Looked at the top ${rows.length}: ${parts.join(", ")}.`;
}
