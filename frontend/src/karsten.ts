import type { DeckRow } from "./deckListModel";

// How many sources of a color a 99-card deck needs to cast its spells on curve, by Frank Karsten's 2022 tables
// ("How Many Sources Do You Need to Consistently Cast Your Spells? A 2022 Update"). The numbers are for a
// Commander deck: they include the free first mulligan and the free first draw. They were read from Moxgate's
// copy of the 99-card column; a second site's ten figures for the cheapest costs match it. The article itself
// wouldn't load as text, so check them against it if they matter.
//
// A cost is described by its generic mana and by how many symbols of one color it has: {2}{W}{W} is 2 generic and
// 2 pips, which Karsten writes "2CC". The list for a pip count is indexed by the generic mana, so
// SOURCES[2][2] is 2CC.
const SOURCES: Record<number, number[]> = {
  1: [19, 19, 18, 16, 15, 14], // C, 1C, 2C, 3C, 4C, 5C
  2: [30, 28, 26, 23, 22, 20], // CC, 1CC, 2CC, 3CC, 4CC, 5CC
  3: [36, 33, 30, 28, 26], // CCC, 1CCC, 2CCC, 3CCC, 4CCC
  4: [39, 36], // CCCC, 1CCCC
};

const COLORS = ["W", "U", "B", "R", "G"];

// The sources Karsten asks for a cost of `generic` generic mana and `pips` symbols of the color. Past the end of
// his table the last entry is used: a cost with more mana needs no more sources, so this can overstate a very
// expensive card, never understate it. A card of two or more colors needs one source more of each ("an
// imprecise rule of thumb", in his words), as it needs all its colors at once.
export function sourcesFor(generic: number, pips: number, gold: boolean): number {
  const row = SOURCES[Math.min(Math.max(pips, 1), 4)];
  return row[Math.min(Math.max(generic, 0), row.length - 1)] + (gold ? 1 : 0);
}

export type Cost = {
  manaValue: number;
  // The colored symbols of each color. Hybrid and Phyrexian symbols are left out: they can be paid some other
  // way, so they ask for no one color.
  pips: Record<string, number>;
};

// "{2}{U}{B}" → 4 mana value, one U and one B. Only the first face of a card that lists two costs
// ("{5}{U} // {1}{U}") counts: it is the card you cast. A card with no cost, or a cost of nothing but {0}, has no
// pips, and a land has no cost at all, so null.
export function parseCost(manaCost: string | null | undefined): Cost | null {
  if (!manaCost) return null;
  const pips: Record<string, number> = {};
  let manaValue = 0;
  for (const m of manaCost.split("//")[0].matchAll(/\{([^}]+)\}/g)) {
    const symbol = m[1].toUpperCase();
    if (/^\d+$/.test(symbol)) manaValue += Number(symbol);
    else if (["X", "Y", "Z"].includes(symbol)) continue;
    else if (COLORS.includes(symbol)) {
      pips[symbol] = (pips[symbol] ?? 0) + 1;
      manaValue += 1;
    } else manaValue += /^\d+\//.test(symbol) ? Number(symbol.split("/")[0]) : 1; // {2/W} is worth 2, other symbols 1
  }
  return { manaValue, pips };
}

// One card's ask of one color.
export type Need = {
  name: string;
  cost: string;
  copies: number;
  color: string;
  sources: number;
};

export type Needs = {
  // For each color, every spell that has a symbol of it.
  byColor: Map<string, Need[]>;
  // Cards that aren't lands and whose cost isn't known yet, counting copies.
  unknown: number;
};

export function needsOf(rows: DeckRow[]): Needs {
  const byColor = new Map<string, Need[]>(COLORS.map((c) => [c, []]));
  let unknown = 0;
  for (const r of rows) {
    if (r.type === "Lands") continue;
    const manaCost = r.info?.manaCost;
    if (manaCost === undefined) {
      unknown += r.count;
      continue;
    }
    const cost = parseCost(manaCost);
    if (!cost) continue;
    const colors = COLORS.filter((c) => cost.pips[c]);
    for (const color of colors) {
      const pips = cost.pips[color];
      byColor.get(color)!.push({
        name: r.name,
        cost: manaCost!.split("//")[0].trim(),
        copies: r.count,
        color,
        // The other colors' symbols count as generic mana here: that is how Karsten splits a gold cost.
        sources: sourcesFor(cost.manaValue - pips, pips, colors.length > 1),
      });
    }
  }
  return { byColor, unknown };
}

export type SourceCheck = {
  color: string;
  have: number;
  // The most any one of its spells asks for; 0 if no spell has a symbol of the color.
  target: number;
  // The spell that asks for the most, and for how many.
  hardest: Need | null;
  // The color's spells, counting copies, and how many of them `have` is enough for.
  cards: number;
  covered: number;
  // The spells `have` is not enough for, most demanding first.
  behind: Need[];
  verdict: "enough" | "short" | "unused";
};

// Sources you have, per color, set against what the deck's spells ask for.
export function checkSources(have: { color: string; sources: number }[], needs: Needs): SourceCheck[] {
  const EPSILON = 1e-9; // Sources are in quarters and thirds, so allow for rounding.
  return have.map(({ color, sources }) => {
    const list = needs.byColor.get(color) ?? [];
    const ranked = [...list].sort((a, b) => b.sources - a.sources || a.name.localeCompare(b.name));
    const hardest = ranked[0] ?? null;
    const behind = ranked.filter((n) => n.sources > sources + EPSILON);
    const cards = list.reduce((n, x) => n + x.copies, 0);
    const missed = behind.reduce((n, x) => n + x.copies, 0);
    return {
      color,
      have: sources,
      target: hardest?.sources ?? 0,
      hardest,
      cards,
      covered: cards - missed,
      behind,
      verdict: !hardest ? "unused" : behind.length === 0 ? "enough" : "short",
    };
  });
}
