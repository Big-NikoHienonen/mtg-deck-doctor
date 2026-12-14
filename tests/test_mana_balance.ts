/**
 * Tests for the Manalytics comparison of colored symbols with mana sources (frontend/src/manaBalance.ts). It is
 * plain TypeScript with only type imports, so Node runs it as it is (Node 22.18 or later; on 22.6 to 22.17 add
 * --experimental-strip-types). Run with
 *
 *     node tests/test_mana_balance.ts
 */

import { CREATURE, ROCK, fetchedColors, manaBalance } from "../frontend/src/manaBalance.ts";

let pass = 0, fail = 0;
const check = (name: string, ok: unknown, detail = "") => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + name + (detail ? `  [${detail}]` : "")); };

const row = (name: string, type: string, count: number, produced?: string[]) =>
  ({ name, count, type, info: produced === undefined ? {} : { producedMana: produced }, price: null, manaValue: 0, colors: [], isCommander: false }) as any;
const symbols = (o: Record<string, number>) => ["W", "U", "B", "R", "G", "C"].map((color) => ({ color, symbols: o[color] ?? 0 }));
const by = (b: ReturnType<typeof manaBalance>, c: string) => b.colors.find((x) => x.color === c)!;

// A Grixis-ish deck: lots of black symbols, but the mana leans red.
const rows = [
  row("Swamp", "Lands", 3, ["B"]), row("Mountain", "Lands", 8, ["R"]), row("Island", "Lands", 4, ["U"]),
  row("Dimir Guildgate", "Lands", 1, ["B", "U"]), row("Command Tower", "Lands", 1, ["B", "U", "R", "W", "G"]),
  row("Sol Ring", "Artifacts", 1, ["C"]), row("Arcane Signet", "Artifacts", 1, ["B", "U", "R", "W", "G"]),
  row("Dark Ritual", "Instants", 1, ["B"]), row("Rampant Growth", "Sorceries", 1, []),
];
const b = manaBalance(symbols({ B: 20, U: 10, R: 10 }), rows, ["B", "U", "R"]);
check("only the deck's colors are shown", b.colors.map((c) => c.color).join("") === "UBR", b.colors.map((c) => c.color).join(""));
check("a land counts for each color it makes", by(b, "B").lands === 3 + 1 + 1 && by(b, "U").lands === 4 + 1 + 1 && by(b, "R").lands === 8 + 1);
check("a rock counts under other, as three quarters of a source", by(b, "B").other === ROCK && by(b, "R").other === ROCK, String(by(b, "B").other));
check("'any color' is limited to the commander's colors (no W or G)", b.colors.every((c) => c.color !== "W" && c.color !== "G"));
check("a ritual (instant) is not a source", by(b, "B").sources === 3 + 1 + 1 + ROCK, String(by(b, "B").sources));
check("Sol Ring counts as colorless, not as a color", b.colorlessSources === 1);
check("symbol shares add up to 1", Math.abs(b.colors.reduce((n, c) => n + c.symbolShare, 0) - 1) < 1e-9);
check("source shares add up to 1", Math.abs(b.colors.reduce((n, c) => n + c.sourceShare, 0) - 1) < 1e-9);
check("land and other shares add up to the source share", b.colors.every((c) => Math.abs(c.landShare + c.otherShare - c.sourceShare) < 1e-9));
check("black is short: half the symbols, a smaller share of the sources", by(b, "B").symbolShare === 0.5 && by(b, "B").verdict === "short", `${by(b, "B").symbolShare} vs ${by(b, "B").sourceShare}`);
check("red, with plenty of mana, is fine", by(b, "R").verdict === "ok");
check("nothing is unknown", b.unknown === 0);

// A color with symbols and no source at all.
const none = manaBalance(symbols({ W: 2, G: 8 }), [row("Forest", "Lands", 10, ["G"])], ["W", "G"]);
check("a color with symbols and no source is 'none'", by(none, "W").verdict === "none" && by(none, "G").verdict === "ok");

// A color in the identity with no symbols: shown, never short.
const idle = manaBalance(symbols({ G: 5 }), [row("Forest", "Lands", 5, ["G"]), row("Island", "Lands", 2, ["U"])], ["G", "U"]);
check("a color in the identity with no symbols is shown and fine", by(idle, "U").verdict === "ok" && by(idle, "U").symbols === 0);

// A splash with a symbol but outside the identity (hybrid/odd data) still shows.
const splash = manaBalance(symbols({ R: 1, G: 20 }), [row("Forest", "Lands", 10, ["G"])], ["G"]);
check("a color with symbols but outside the identity is shown", splash.colors.some((c) => c.color === "R"));

// Unknown mana production.
const partial = manaBalance(symbols({ G: 5 }), [row("Forest", "Lands", 5, ["G"]), row("Mystery", "Artifacts", 2, undefined)], ["G"]);
check("cards with no mana production recorded are counted as unknown, not as non-sources", partial.unknown === 2);
const noinfo = manaBalance(symbols({ G: 5 }), [{ ...row("Forest", "Lands", 3), info: undefined }], ["G"]);
check("a card that hasn't loaded at all is unknown too", noinfo.unknown === 3);

// A colorless deck.
const colorless = manaBalance(symbols({}), [row("Wastes", "Lands", 20, ["C"]), row("Sol Ring", "Artifacts", 1, ["C"])], []);
check("a colorless deck has no colors to compare", colorless.colors.length === 0 && colorless.colorlessSources === 21 && colorless.totalSymbols === 0);

// No sources and no symbols at all: nothing divides by zero.
const empty = manaBalance(symbols({}), [], ["W"]);
check("an empty deck doesn't divide by zero", empty.colors.length === 1 && empty.colors[0].symbolShare === 0 && empty.colors[0].sourceShare === 0 && empty.colors[0].verdict === "ok");

// The boundary: exactly 10 points short is short, just under is not.
const edge = manaBalance(symbols({ W: 50, U: 50 }), [row("Plains", "Lands", 40, ["W"]), row("Island", "Lands", 60, ["U"])], ["W", "U"]);
check("ten points short counts as short", by(edge, "W").verdict === "short", `${by(edge, "W").symbolShare} vs ${by(edge, "W").sourceShare}`);
const near = manaBalance(symbols({ W: 50, U: 50 }), [row("Plains", "Lands", 41, ["W"]), row("Island", "Lands", 59, ["U"])], ["W", "U"]);
check("nine points short does not", by(near, "W").verdict === "ok");

// What each kind of card is worth.
const elf = row("Llanowar Elves", "Creatures", 2, ["G"]);
const sprawl = row("Utopia Sprawl", "Enchantments", 1, ["G"]);
const worths = manaBalance(symbols({ G: 5 }), [row("Forest", "Lands", 4, ["G"]), row("Sol Ring", "Artifacts", 1, ["C"]), row("Wild Growth Rock", "Artifacts", 2, ["G"]), elf, sprawl], ["G"]);
check("a land is worth 1, a rock 3/4, a creature or anything else 1/2", by(worths, "G").lands === 4 && by(worths, "G").other === 2 * ROCK + 2 * CREATURE + CREATURE, `${by(worths, "G").lands} + ${by(worths, "G").other}`);
check("the weights add up to the sources", by(worths, "G").sources === 4 + 2 * ROCK + 3 * CREATURE);

// Fetch lands: the oracle text as Scryfall gives it.
const FLOODED = "{T}, Pay 1 life, Sacrifice this land: Search your library for a Plains or Island card, put it onto the battlefield, then shuffle.";
const WILDS = "{T}, Sacrifice this land: Search your library for a basic land card, put it onto the battlefield tapped, then shuffle.";
const LANDSCAPE = "{T}: Add {C}.\n{T}, Sacrifice this land: Search your library for a basic Forest, Island, or Mountain card, put it onto the battlefield tapped, then shuffle.";
const PANORAMA = "{T}: Add {C}.\n{1}, {T}, Sacrifice this land: Search your library for a basic Plains, Island, or Swamp card, put it onto the battlefield tapped, then shuffle.";
const withText = (r: any, oracleText: string) => ({ ...r, info: { ...r.info, oracleText } });
const WUBRG = ["W", "U", "B", "R", "G"];
const show = (m: Map<string, number> | null) => (m ? [...m].map(([c, w]) => `${c}${w}`).join(" ") : "null");
check("a land that fetches named land types is a source of those colors", show(fetchedColors(FLOODED, WUBRG)) === "W1 U1", show(fetchedColors(FLOODED, WUBRG)));
check("a fetch land is a source only of the commander's colors", show(fetchedColors(FLOODED, ["U", "B"])) === "U1");
check("a fetch land for colors outside the identity is no source", fetchedColors(FLOODED, ["B", "R"]) === null);
check("a land that fetches any basic is a whole source of each color in two colors", show(fetchedColors(WILDS, ["G", "U"])) === "G1 U1", show(fetchedColors(WILDS, ["G", "U"])));
check("and two thirds of a source of each in three or more", [...(fetchedColors(WILDS, ["G", "U", "R"]) ?? [])].every(([, w]) => Math.abs(w - 2 / 3) < 1e-9));
check("a Landscape names its basic land types", show(fetchedColors(LANDSCAPE, WUBRG)) === "G1 U1 R1" || show(fetchedColors(LANDSCAPE, WUBRG)) === "U1 R1 G1", show(fetchedColors(LANDSCAPE, WUBRG)));
check("a Panorama costs mana to use, so it is not a fetch land", fetchedColors(PANORAMA, WUBRG) === null);
check("a card with no text is not a fetch land", fetchedColors(null, WUBRG) === null && fetchedColors("", WUBRG) === null);
check("a card that fetches something else is not a fetch land", fetchedColors("{T}, Sacrifice this land: Search your library for a Gate card, put it onto the battlefield.", WUBRG) === null);

const fetches = manaBalance(symbols({ W: 5, U: 5 }), [withText(row("Flooded Strand", "Lands", 1, []), FLOODED), withText(row("Evolving Wilds", "Lands", 1, []), WILDS)], ["W", "U"]);
check("fetch lands count in the balance", by(fetches, "W").lands === 2 && by(fetches, "U").lands === 2, `${by(fetches, "W").lands} ${by(fetches, "U").lands}`);
const taps = manaBalance(symbols({ U: 5 }), [withText(row("Fetchy Island", "Lands", 1, ["U"]), FLOODED)], ["W", "U"]);
check("a land that taps for a color and fetches it is one source of it, not two", by(taps, "U").lands === 1 && by(taps, "W").lands === 1);
const creatureFetch = manaBalance(symbols({ W: 5 }), [withText(row("Odd Creature", "Creatures", 1, []), FLOODED)], ["W", "U"]);
check("only a land can be a fetch land", by(creatureFetch, "W").sources === 0);
const three = manaBalance(symbols({ W: 3, U: 3, B: 3 }), [withText(row("Terramorphic Expanse", "Lands", 3, []), WILDS)], ["W", "U", "B"]);
check("basic fetches in three colors add up by copy at two thirds", Math.abs(by(three, "W").lands - 2) < 1e-9, String(by(three, "W").lands));

console.log(`\n${pass}/${pass + fail} passed`); process.exit(fail ? 1 : 0);
