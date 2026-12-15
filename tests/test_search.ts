/**
 * Tests for the list of the library and the filter of a library search (frontend/src/search.ts). It is plain
 * TypeScript, so Node runs it as it is (Node 22.18 or later; on 22.6 to 22.17 add --experimental-strip-types).
 * Run with
 *
 *     node tests/test_search.ts
 */

import { CARD_TYPES, filterEntries, fold, libraryEntries, typeCounts, typesOf } from "../frontend/src/search.ts";
import type { LibraryEntry } from "../frontend/src/search.ts";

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
const names = (es: readonly LibraryEntry[]) => es.map((e) => e.name).join("|");

// ---- the text as it is compared
{
  check("case doesn't matter", fold("Sol RING") === "sol ring");
  check("accents don't matter", fold("Lim-Dûl's Vault") === "lim dul s vault".replace(" s ", "s ") && fold("Jötun Grunt") === "jotun grunt");
  check("apostrophes are dropped, straight and curly", fold("Gaea's Cradle") === "gaeas cradle" && fold("Gaea’s Cradle") === "gaeas cradle");
  check("a comma is dropped", fold("Atraxa, Praetors' Voice") === "atraxa praetors voice");
  check("a hyphen is a space", fold("Lim-Dûl") === "lim dul");
  check("Æ is ae, and Œ is oe", fold("Æther Vial") === "aether vial" && fold("Ætherize") === "aetherize" && fold("Œuvre") === "oeuvre");
  check("an empty text stays empty", fold("") === "");
}

// ---- the list of the library
{
  const lib = ["Sol Ring", "Forest", "Forest", "Birds of Paradise", "Forest", "Ætherize", "Island", "Sol Ring"];
  const es = libraryEntries(lib);
  check("one entry for each name", es.length === 5 && new Set(es.map((e) => e.name)).size === 5);
  check("the entries are in alphabetical order", names(es) === "Ætherize|Birds of Paradise|Forest|Island|Sol Ring");
  check("each entry counts its copies", es.find((e) => e.name === "Forest")!.count === 3 && es.find((e) => e.name === "Sol Ring")!.count === 2 && es.find((e) => e.name === "Island")!.count === 1);
  check("the counts add up to the library", es.reduce((n, e) => n + e.count, 0) === lib.length);
  check("the index is the place of the first copy", es.find((e) => e.name === "Forest")!.index === 1 && es.find((e) => e.name === "Sol Ring")!.index === 0 && es.find((e) => e.name === "Island")!.index === 6);
  check("every index points at a card of its name", es.every((e) => lib[e.index] === e.name));
  check("an empty library has no entries", libraryEntries([]).length === 0);
  check("the library isn't changed", lib.join() === "Sol Ring,Forest,Forest,Birds of Paradise,Forest,Ætherize,Island,Sol Ring");
  check("accents sort with their letter", names(libraryEntries(["Zada", "Ätna", "Apple", "Éclair"])) === "Apple|Ätna|Éclair|Zada");
  check("names that read the same come in a fixed order, whichever the library lists first", names(libraryEntries(["Æther Vial", "Aether Vial"])) === names(libraryEntries(["Aether Vial", "Æther Vial"])) && names(libraryEntries(["Æther Vial", "Aether Vial"])) === "Aether Vial|Æther Vial");
  check("the case of a name doesn't reorder it", names(libraryEntries(["b card", "A card", "c card"])) === "A card|b card|c card");

  // The order of the library doesn't show in the list, so a search doesn't give away what you draw next.
  const rand = seeded(4);
  let same = true;
  for (let n = 0; n < 200; n++) {
    const shuffledLib = lib.map((c) => [rand(), c] as const).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
    const other = libraryEntries(shuffledLib);
    if (names(other) !== names(es) || other.some((e, i) => e.count !== es[i].count || shuffledLib[e.index] !== e.name)) same = false;
  }
  check("the names and counts don't depend on the order of the library", same);
}

// ---- the types of a card
{
  check("a creature", typesOf("Legendary Creature — Dragon God").join() === "Creature");
  check("a basic land", typesOf("Basic Land — Forest").join() === "Land");
  check("two types are in the order of the list", typesOf("Artifact Creature — Golem").join() === "Creature,Artifact" && typesOf("Enchantment Creature — Nymph").join() === "Creature,Enchantment");
  check("a subtype isn't a type", typesOf("Creature — Land Dragon").join() === "Creature" && typesOf("Artifact — Equipment").join() === "Artifact");
  check("a card of two faces has both faces' types", typesOf("Sorcery // Land").join() === "Land,Sorcery" && typesOf("Creature — Human // Creature — Werewolf").join() === "Creature");
  check("a face with a subtype doesn't hide the types of the other face", typesOf("Legendary Creature — Human Wizard // Legendary Planeswalker — Jace").join() === "Creature,Planeswalker" && typesOf("Creature — Human // Land").join() === "Land,Creature");
  check("the same type on both faces counts once", typesOf("Instant // Instant").join() === "Instant");
  check("old and new type words", typesOf("Tribal Instant — Goblin").join() === "Instant" && typesOf("Kindred Sorcery — Elf").join() === "Sorcery");
  check("planeswalkers and battles", typesOf("Legendary Planeswalker — Jace").join() === "Planeswalker" && typesOf("Battle — Siege").join() === "Battle");
  check("no type line has no types", typesOf(null).length === 0 && typesOf(undefined).length === 0 && typesOf("").length === 0);
  check("a word that only contains a type isn't one", typesOf("Landfall Creature").join() === "Creature" && typesOf("Creaturefolk").length === 0);
  check("the types are case-sensitive, as printed", typesOf("land").length === 0);

  const lines: Record<string, string> = { Forest: "Basic Land — Forest", Island: "Basic Land — Island", "Sol Ring": "Artifact", Tiamat: "Legendary Creature — Dragon God", Solemn: "Artifact Creature — Golem", Bolt: "Instant" };
  const es = libraryEntries(["Forest", "Forest", "Forest", "Island", "Sol Ring", "Tiamat", "Solemn", "Solemn", "Bolt", "Mystery"]);
  const counts = typeCounts(es, (n) => lines[n]);
  check("the counts are of cards, not names", counts.find((c) => c.type === "Land")!.cards === 4);
  check("a card of two types counts for both", counts.find((c) => c.type === "Creature")!.cards === 3 && counts.find((c) => c.type === "Artifact")!.cards === 3);
  check("only the types that are there are listed, in order", counts.map((c) => c.type).join() === "Land,Creature,Artifact,Instant");
  check("a card with no type line counts for no type", counts.reduce((n, c) => n + c.cards, 0) === 4 + 3 + 3 + 1);
  check("no entries, no counts", typeCounts([], () => "Land").length === 0);
  check("the list of types is what the filter knows", CARD_TYPES.length === 8 && new Set(CARD_TYPES).size === 8);
}

// ---- the filter
{
  const lines: Record<string, string> = {
    "Sol Ring": "Artifact",
    Forest: "Basic Land — Forest",
    Island: "Basic Land — Island",
    "Gaea's Cradle": "Legendary Land",
    "Jötun Grunt": "Creature — Giant Soldier",
    Tiamat: "Legendary Creature — Dragon God",
    "Dragon Mage": "Creature — Dragon Wizard",
    "Lim-Dûl's Vault": "Instant",
    Cultivate: "Sorcery",
    "Shatterskull Smashing": "Sorcery // Land",
  };
  const lib = Object.keys(lines).concat(["Forest", "Forest", "Mystery Card"]);
  const es = libraryEntries(lib);
  const typeOf = (n: string) => lines[n];
  const find = (q: string, t: string | null = null) => names(filterEntries(es, q, t, typeOf));

  check("no query and no type keeps everything", filterEntries(es, "", null, typeOf).length === es.length && find("   ") === names(es));
  check("a word in the name", find("cradle") === "Gaea's Cradle");
  check("a part of a word", find("cult") === "Cultivate");
  check("the case doesn't matter", find("SOL RING") === "Sol Ring" && find("sol ring") === "Sol Ring");
  check("a word in the type line finds a subtype", find("dragon") === "Dragon Mage|Tiamat");
  check("accents and punctuation don't get in the way", find("jotun") === "Jötun Grunt" && find("gaeas") === "Gaea's Cradle" && find("lim dul") === "Lim-Dûl's Vault" && find("Gaea’s") === "Gaea's Cradle");
  check("every word has to match, anywhere in the name or the type line", find("dragon god") === "Tiamat" && find("legendary dragon") === "Tiamat" && find("ring artifact") === "Sol Ring");
  check("the words can be in any order", find("god dragon") === "Tiamat");
  check("a word that matches nothing finds nothing", find("zzz") === "" && find("dragon zzz") === "");
  check("a type narrows the list", find("", "Land") === "Forest|Gaea's Cradle|Island|Shatterskull Smashing");
  check("a type and a query together", find("forest", "Land") === "Forest" && find("dragon", "Land") === "");
  check("a card of two faces is found under either type", find("", "Sorcery") === "Cultivate|Shatterskull Smashing" && find("smashing", "Land") === "Shatterskull Smashing");
  check("the subtype isn't a type", find("", "Creature") === "Dragon Mage|Jötun Grunt|Tiamat");
  check("a card with no type line is found by its name, and by no type", find("mystery") === "Mystery Card" && !find("", "Land").includes("Mystery") && !find("", "Creature").includes("Mystery"));
  check("Æ is found by typing ae", (() => { const e2 = libraryEntries(["Æther Vial", "Aether Hub"]); return names(filterEntries(e2, "aether v", null, () => "Artifact")) === "Æther Vial"; })());
  check("the type line is searched as text too", find("basic") === "Forest|Island");
  check("the order of the entries is kept", find("a") === names(es.filter((e) => fold(`${e.name} ${lines[e.name] ?? ""}`).includes("a"))));
  check("the entries given aren't changed", es.length === 11 && names(es) === names(libraryEntries(lib)));
  check("the entries returned are the entries given", filterEntries(es, "tiamat", null, typeOf)[0] === es.find((e) => e.name === "Tiamat"));
  check("an empty list stays empty", filterEntries([], "a", "Land", typeOf).length === 0);

  // Whatever is asked: the result is part of the list in its order, a longer query never finds more, and a card is
  // found by its own name.
  const rand = seeded(17);
  const words = ["a", "e", "dragon", "land", "forest", "sol", "creature", "god", "the", "zz", "ring", "basic", "ö", "'"];
  let subset = true, monotone = true, ownName = true;
  for (let n = 0; n < 400; n++) {
    const k = 1 + Math.floor(rand() * 3);
    const q = Array.from({ length: k }, () => words[Math.floor(rand() * words.length)]);
    const type = rand() < 0.4 ? CARD_TYPES[Math.floor(rand() * CARD_TYPES.length)] : null;
    const all = filterEntries(es, q.join(" "), type, typeOf);
    const fewer = filterEntries(es, q.slice(0, -1).join(" "), type, typeOf);
    if (!all.every((e, i) => es.includes(e) && (i === 0 || es.indexOf(all[i - 1]) < es.indexOf(e)))) subset = false;
    if (!all.every((e) => fewer.includes(e))) monotone = false;
  }
  for (const e of es) if (!filterEntries(es, e.name, null, typeOf).includes(e)) ownName = false;
  check("random searches: the result is part of the list, in its order", subset);
  check("random searches: a word more never finds more", monotone);
  check("every card is found by its own name", ownName);
}

console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail === 0 ? 0 : 1);
