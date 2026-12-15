// Finding a card in the library, apart from the page: the list of what the library holds, and the filter that
// narrows it. Arena's library search (ArenaTable.tsx) shows it.
//
// The list has one entry for each name, in alphabetical order. It says what the library holds and not the order it
// is in, so a search doesn't show you your next draw.

// One name in the library: how many copies it has, and the place in the library of the first of them.
export type LibraryEntry = { name: string; index: number; count: number };

// The card types you can narrow a search to, in the order they are listed.
export const CARD_TYPES = ["Land", "Creature", "Artifact", "Enchantment", "Instant", "Sorcery", "Planeswalker", "Battle"];

// The text as it is compared: without case, accents, apostrophes and commas, with Æ as "ae", and with a hyphen as a
// space, so that "gaeas cradle" finds Gaea's Cradle, "lim dul" finds Lim-Dûl and "aether vial" finds Æther Vial.
export function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/æ/g, "ae")
    .replace(/œ/g, "oe")
    .replace(/[’'`,]/g, "")
    .replace(/-/g, " ");
}

// One entry for each name in the library, by name. `index` is the place of the first copy in the library.
export function libraryEntries(library: readonly string[]): LibraryEntry[] {
  const byName = new Map<string, LibraryEntry>();
  library.forEach((name, index) => {
    const entry = byName.get(name);
    if (entry) entry.count++;
    else byName.set(name, { name, index, count: 1 });
  });
  return [...byName.values()].sort((a, b) => {
    const x = fold(a.name);
    const y = fold(b.name);
    return x < y ? -1 : x > y ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  });
}

// The card types of a type line, in the order of CARD_TYPES. The types are what comes before the dash, and a card
// with two faces has the types of both, so "Sorcery // Land" is a sorcery and a land.
export function typesOf(typeLine: string | null | undefined): string[] {
  const found = new Set<string>();
  for (const face of (typeLine ?? "").split("//")) {
    for (const word of face.split("—")[0].split(/\s+/)) if (CARD_TYPES.includes(word)) found.add(word);
  }
  return CARD_TYPES.filter((type) => found.has(type));
}

// How many cards of the entries have each type, for the types that have any. A card of two types counts for both.
export function typeCounts(entries: readonly LibraryEntry[], typeLineOf: (name: string) => string | null | undefined): { type: string; cards: number }[] {
  const cards = new Map<string, number>();
  for (const e of entries) for (const type of typesOf(typeLineOf(e.name))) cards.set(type, (cards.get(type) ?? 0) + e.count);
  return CARD_TYPES.filter((type) => cards.has(type)).map((type) => ({ type, cards: cards.get(type)! }));
}

// The entries that match a search: each word of `query` is in the name or the type line, and the card has `type`
// if one is given. The order is kept. A card with no type line yet can be found by its name only.
export function filterEntries(entries: readonly LibraryEntry[], query: string, type: string | null, typeLineOf: (name: string) => string | null | undefined): LibraryEntry[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return entries.filter((e) => {
    const line = typeLineOf(e.name);
    if (type && !typesOf(line).includes(type)) return false;
    const text = fold(`${e.name} ${line ?? ""}`);
    return words.every((w) => text.includes(w));
  });
}
