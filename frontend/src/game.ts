// A solo game of Commander after the opening hand, apart from the page: turns, drawing, and moving cards between
// the hand, the battlefield and the graveyard. Arena (ArenaTable.tsx) shows it. The rules of the opening hand are
// in opening.ts.
//
// This is a goldfish: nobody else is at the table, and nothing here reads a card's text. You move the cards by
// hand, so an effect that isn't a move you can make (a counter, a trigger) isn't played. A search of the library
// is one of the moves: `takeFromLibrary` takes a card to the hand or the battlefield, and `shuffleLibrary` is the
// shuffle after it. The module keeps count of the turn and of the land drop, and nothing else is enforced: a second
// land in a turn is allowed and shows as over the limit, because cards like Exploration allow it.
//
// Cards are names, and a deck holds many of the same name, so a card in a zone is found by its place in the list.

// The ".ts" lets Node load this file for the tests, which import a value from opening.ts.
import { shuffled, type Opening, type Random } from "./opening.ts";

// How many lands a turn lets you play from your hand.
export const LAND_DROPS = 1;

export type Game = {
  // The cards in hand, in the order they came.
  hand: string[];
  // The rest of the deck, the top card first.
  library: string[];
  // Every permanent, in the order it arrived. Which of them are lands is up to the page (cardKind).
  battlefield: string[];
  // The last card to arrive is the last in the list.
  graveyard: string[];
  // The first turn is 1.
  turn: number;
  // Whether you went first, and so skipped the draw of turn 1.
  onThePlay: boolean;
  // The lands played from the hand this turn.
  landDrops: number;
};

export type Zone = "hand" | "battlefield" | "graveyard";

// What a card does when you play it: a land is played as your land drop, a permanent stays on the battlefield, and a
// spell, an instant or a sorcery, resolves and goes to the graveyard.
export type Kind = "land" | "permanent" | "spell";

// The kind of a card from its type line. A card with two faces counts as its front face, as the rest of the app
// does, so "Sorcery // Land" is a spell. A card with no type line yet is taken to be a permanent.
export function cardKind(typeLine: string | null | undefined): Kind {
  if (!typeLine) return "permanent";
  // The card types are what comes before the dash. A subtype after it, such as the Land of "Artifact — Land", isn't
  // a type.
  const types = typeLine.split("//")[0].split("—")[0];
  if (/\bLand\b/.test(types)) return "land";
  if (/\b(Instant|Sorcery)\b/.test(types)) return "spell";
  return "permanent";
}

// Starts the game from a kept hand. The first turn begins: if you are on the draw you take its card, when the
// library has one.
export function startGame(opening: Opening, onThePlay: boolean): Game {
  if (!opening.kept) throw new Error("The hand has to be kept before the game starts.");
  const game: Game = { hand: [...opening.hand], library: [...opening.library], battlefield: [], graveyard: [], turn: 1, onThePlay, landDrops: 0 };
  return onThePlay || !canDraw(game) ? game : draw(game);
}

export const canDraw = (game: Game): boolean => game.library.length > 0;

// Takes the top card of the library into the hand.
export function draw(game: Game): Game {
  if (!canDraw(game)) throw new Error("The library is empty.");
  const [top, ...library] = game.library;
  return { ...game, hand: [...game.hand, top], library };
}

// Begins the next turn: the land drop comes back and you draw. With an empty library nothing is drawn, which in a
// real game would lose it for you.
export function nextTurn(game: Game): Game {
  const next = { ...game, turn: game.turn + 1, landDrops: 0 };
  return canDraw(next) ? draw(next) : next;
}

// Moves the card at `index` of one zone to the end of another. A card that arrives on the battlefield or in the
// graveyard goes to the end of that list, and one that goes back to the hand to the end of the hand.
export function moveCard(game: Game, from: Zone, index: number, to: Zone): Game {
  if (from === to) throw new Error("A card can't move to the zone it is in.");
  const source = game[from];
  if (!Number.isInteger(index) || index < 0 || index >= source.length) throw new Error(`There is no card ${index} in the ${from}.`);
  return { ...game, [from]: source.filter((_, i) => i !== index), [to]: [...game[to], source[index]] };
}

// Where a card taken from the library goes.
export type Fetched = "hand" | "battlefield";

// Takes the card at `index` of the library, as a search of it does, to the hand or the battlefield, where it arrives
// last. The card isn't played from the hand, so a land taken onto the battlefield doesn't use the land drop. The
// rest of the library keeps its order; the shuffle that follows a search is `shuffleLibrary`.
export function takeFromLibrary(game: Game, index: number, to: Fetched): Game {
  if (to !== "hand" && to !== "battlefield") throw new Error(`A card from the library can't go to the ${to}.`);
  if (!Number.isInteger(index) || index < 0 || index >= game.library.length) throw new Error(`There is no card ${index} in the library.`);
  return { ...game, library: game.library.filter((_, i) => i !== index), [to]: [...game[to], game.library[index]] };
}

// Shuffles the library, every order as likely as any other.
export function shuffleLibrary(game: Game, random: Random): Game {
  return { ...game, library: shuffled(game.library, random) };
}

// Plays the card at `index` of the hand by its kind. A land counts as a land drop.
export function play(game: Game, index: number, kind: Kind): Game {
  const moved = moveCard(game, "hand", index, kind === "spell" ? "graveyard" : "battlefield");
  return kind === "land" ? { ...moved, landDrops: moved.landDrops + 1 } : moved;
}

// Whether more lands were played this turn than the turn allows. The module lets it happen; the page shows it.
export const overLandDrop = (game: Game): boolean => game.landDrops > LAND_DROPS;

// The places in the battlefield, in the order they arrived, of the cards of the given kind.
export function battlefieldOf(game: Game, kind: Kind, kindOf: (name: string) => Kind): number[] {
  const places: number[] = [];
  game.battlefield.forEach((name, i) => {
    if (kindOf(name) === kind) places.push(i);
  });
  return places;
}

// What the permanents on the battlefield can tap for: the colors WUBRG then C that any of them makes. `producedBy`
// says what a card makes, and is undefined for a card it doesn't know.
export function colorsOnBattlefield(game: Game, producedBy: (name: string) => readonly string[] | undefined): string[] {
  const made = new Set<string>();
  for (const name of game.battlefield) for (const c of producedBy(name) ?? []) made.add(c);
  return ["W", "U", "B", "R", "G", "C"].filter((c) => made.has(c));
}
