/**
 * Tests for the Karsten source requirements (frontend/src/karsten.ts): the 99-card table, reading a mana cost,
 * what each spell asks of each color, and how that compares with the sources a deck has. It is plain TypeScript
 * with only type imports, so Node runs it as it is (Node 22.18 or later; on 22.6 to 22.17 add
 * --experimental-strip-types). Run with
 *
 *     node tests/test_karsten.ts
 */

import { checkSources, needsOf, parseCost, sourcesFor } from "../frontend/src/karsten.ts";

let pass = 0, fail = 0;
const check = (name: string, ok: unknown, detail = "") => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + name + (detail ? `  [${detail}]` : "")); };

// ---- the table: every cost Karsten lists for 99 cards, by his own label ("2CC" is 2 generic mana and two pips)
const TABLE: Record<string, number> = {
  C: 19, "1C": 19, "2C": 18, "3C": 16, "4C": 15, "5C": 14,
  CC: 30, "1CC": 28, "2CC": 26, "3CC": 23, "4CC": 22, "5CC": 20,
  CCC: 36, "1CCC": 33, "2CCC": 30, "3CCC": 28, "4CCC": 26,
  CCCC: 39, "1CCCC": 36,
};
for (const [label, want] of Object.entries(TABLE)) {
  const generic = Number(label.replace(/C/g, "") || 0);
  const pips = (label.match(/C/g) ?? []).length;
  check(`${label} needs ${want}`, sourcesFor(generic, pips, false) === want, String(sourcesFor(generic, pips, false)));
}
check("the table has all 19 costs", Object.keys(TABLE).length === 19);

// ---- beyond the table
check("a cost past the table's generic mana uses the last entry", sourcesFor(9, 1, false) === 14 && sourcesFor(9, 2, false) === 20 && sourcesFor(9, 3, false) === 26 && sourcesFor(9, 4, false) === 36);
check("five or more pips use the four-pip row", sourcesFor(0, 5, false) === 39);
check("a gold card needs one more", sourcesFor(2, 1, true) === 19 && sourcesFor(0, 2, true) === 31);
check("the more mana a spell costs, the fewer sources it asks for", [0, 1, 2, 3, 4, 5].every((g, i, all) => i === 0 || sourcesFor(g, 2, false) <= sourcesFor(all[i - 1], 2, false)));
check("the more pips, the more sources", [1, 2, 3, 4].every((p, i, all) => i === 0 || sourcesFor(1, p, false) > sourcesFor(1, all[i - 1], false)));

// ---- reading a cost
const cost = (c: string | null | undefined) => parseCost(c);
check("a plain colored cost", JSON.stringify(cost("{2}{W}{W}")) === JSON.stringify({ manaValue: 4, pips: { W: 2 } }), JSON.stringify(cost("{2}{W}{W}")));
check("two colors", cost("{1}{W}{U}")!.manaValue === 3 && cost("{1}{W}{U}")!.pips.W === 1 && cost("{1}{W}{U}")!.pips.U === 1);
check("X is worth nothing", cost("{X}{R}{R}")!.manaValue === 2 && cost("{X}{R}{R}")!.pips.R === 2);
check("a hybrid symbol is mana value 1 and asks for no color", cost("{W/U}{W/U}")!.manaValue === 2 && Object.keys(cost("{W/U}{W/U}")!.pips).length === 0);
check("{2/W} is worth 2 and asks for no color", cost("{2/W}{2/W}")!.manaValue === 4 && Object.keys(cost("{2/W}{2/W}")!.pips).length === 0);
check("a Phyrexian symbol asks for no color", cost("{2}{W/P}")!.manaValue === 3 && Object.keys(cost("{2}{W/P}")!.pips).length === 0);
check("only the first face of two costs counts", cost("{5}{U} // {1}{U}")!.manaValue === 6 && cost("{5}{U} // {1}{U}")!.pips.U === 1);
check("a cost of {0} has no pips", cost("{0}")!.manaValue === 0 && Object.keys(cost("{0}")!.pips).length === 0);
check("no cost (a land) is null", cost("") === null && cost(null) === null && cost(undefined) === null);
check("colorless {C} and snow {S} are worth 1 and ask for no color", cost("{C}{S}")!.manaValue === 2 && Object.keys(cost("{C}{S}")!.pips).length === 0);
check("lowercase symbols read the same", cost("{2}{w}")!.pips.W === 1);

// ---- what a deck's spells ask for
const row = (name: string, type: string, count: number, manaCost: string | null | undefined, isCommander = false) =>
  ({ name, count, type, info: manaCost === undefined ? {} : { manaCost }, price: null, manaValue: 0, colors: [], isCommander }) as any;
const need = (n: ReturnType<typeof needsOf>, color: string, name: string) => n.byColor.get(color)!.find((x) => x.name === name);

const deck = [
  row("Wrath of God", "Sorceries", 1, "{2}{W}{W}"),
  row("Swords to Plowshares", "Instants", 1, "{W}"),
  row("Teferi, Time Raveler", "Planeswalkers", 1, "{1}{W}{U}"),
  row("Counterspell", "Instants", 2, "{U}{U}"),
  row("Plains", "Lands", 20, null),
  row("Ornithopter", "Artifacts", 1, "{0}"),
  row("Mystery", "Artifacts", 3, undefined),
  row("Kenrith", "Creatures", 1, "{4}{W}", true),
];
const n = needsOf(deck);
check("a mono-pip spell: Swords to Plowshares is C", need(n, "W", "Swords to Plowshares")!.sources === 19);
check("a double-pip spell: Wrath of God is 2CC", need(n, "W", "Wrath of God")!.sources === 26);
check("a gold card splits by color and adds one: Teferi asks 19 of white and 19 of blue", need(n, "W", "Teferi, Time Raveler")!.sources === 19 && need(n, "U", "Teferi, Time Raveler")!.sources === 19, `${need(n, "W", "Teferi, Time Raveler")?.sources} ${need(n, "U", "Teferi, Time Raveler")?.sources}`);
check("Teferi shows up under both colors", need(n, "W", "Teferi, Time Raveler") !== undefined && need(n, "U", "Teferi, Time Raveler") !== undefined);
check("two copies are one entry with copies 2", need(n, "U", "Counterspell")!.copies === 2 && need(n, "U", "Counterspell")!.sources === 30);
check("lands ask for nothing", [...n.byColor.values()].every((l) => l.every((x) => x.name !== "Plains")));
const mdfc = needsOf([row("Spell Land", "Lands", 1, "{2}{W}{W}")]);
check("a land asks for nothing even when it has a spell on its other face", mdfc.byColor.get("W")!.length === 0 && mdfc.unknown === 0);
check("a spell of no color asks for nothing", [...n.byColor.values()].every((l) => l.every((x) => x.name !== "Ornithopter")));
check("cards whose cost isn't known are counted, not guessed", n.unknown === 3);
check("the commander is a spell too", need(n, "W", "Kenrith")!.sources === 15 && need(n, "W", "Kenrith")!.copies === 1, String(need(n, "W", "Kenrith")?.sources));
check("a color with no spells has an empty list", n.byColor.get("G")!.length === 0 && n.byColor.get("B")!.length === 0);
check("the cost is kept as written for display", need(n, "W", "Wrath of God")!.cost === "{2}{W}{W}");
const omen = needsOf([row("Dirgur Island Dragon", "Creatures", 1, "{5}{U} // {1}{U}")]);
check("a two-cost card shows only its first cost", need(omen, "U", "Dirgur Island Dragon")!.cost === "{5}{U}" && need(omen, "U", "Dirgur Island Dragon")!.sources === 14);
const noInfo = needsOf([{ ...row("Unloaded", "Creatures", 2, undefined), info: undefined }]);
check("a card that hasn't loaded is unknown", noInfo.unknown === 2);

// ---- the comparison
const sources = (o: Record<string, number>) => ["W", "U", "B", "R", "G"].map((color) => ({ color, sources: o[color] ?? 0 }));
const by = (c: ReturnType<typeof checkSources>, color: string) => c.find((x) => x.color === color)!;
const c = checkSources(sources({ W: 24, U: 31 }), n);
check("white's target is its hardest spell: Wrath of God at 26", by(c, "W").target === 26 && by(c, "W").hardest!.name === "Wrath of God", String(by(c, "W").target));
check("white is short with 24 sources", by(c, "W").verdict === "short");
check("the spells white is short for are listed, hardest first", by(c, "W").behind.map((x) => x.name).join() === "Wrath of God", by(c, "W").behind.map((x) => x.name).join());
check("white covers the spells it has enough for: 3 of 4 (Swords, Teferi, Kenrith; not Wrath)", by(c, "W").cards === 4 && by(c, "W").covered === 3, `${by(c, "W").covered}/${by(c, "W").cards}`);
check("blue has enough with 31", by(c, "U").verdict === "enough" && by(c, "U").behind.length === 0 && by(c, "U").covered === by(c, "U").cards);
check("blue counts its cards by copy: Counterspell twice and Teferi", by(c, "U").cards === 3);
check("a color nothing needs is unused, with a target of 0", by(c, "G").verdict === "unused" && by(c, "G").target === 0 && by(c, "G").hardest === null);
check("exactly the target is enough", by(checkSources(sources({ W: 26 }), n), "W").verdict === "enough");
check("one under is short", by(checkSources(sources({ W: 25.75 }), n), "W").verdict === "short");
check("sources in quarters and thirds don't fall to rounding", by(checkSources(sources({ W: 26 - 1e-12 }), n), "W").verdict === "enough");
check("with no sources, everything is behind", by(checkSources(sources({}), n), "W").covered === 0);
const ties = needsOf([row("B Card", "Creatures", 1, "{W}{W}"), row("A Card", "Creatures", 1, "{W}{W}")]);
check("ties for hardest go by name, so the answer doesn't move", by(checkSources(sources({ W: 1 }), ties), "W").hardest!.name === "A Card");
check("an empty deck has nothing to check", checkSources(sources({ W: 5 }), needsOf([])).every((x) => x.verdict === "unused" && x.cards === 0));

console.log(`\n${pass}/${pass + fail} passed`); process.exit(fail ? 1 : 0);
