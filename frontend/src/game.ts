// A solo game of Commander after the opening hand, apart from the page: turns, drawing, and moving cards between
// the hand, the battlefield, the graveyard and the command zone. Arena (ArenaTable.tsx) shows it. The rules of the
// opening hand are in opening.ts.
//
// This is a goldfish: nobody else is at the table, and nothing here reads a card's text. You move the cards by
// hand, so an effect that isn't a move you can make (a counter, a trigger) isn't played. A search of the library
// is one of the moves: `takeFromLibrary` takes a card to the hand or the battlefield, and `shuffleLibrary` is the
// shuffle after it. So is a look at the top cards (`arrangeTop`: scry, surveil, Dig Through Time), and so is putting a
// card back on the library (`putOnLibrary`: Brainstorm). The module keeps count of the turn, of the land drop, of the commander's casts and of what is tapped, and nothing else is enforced: a second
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
  // The commander while it is in the command zone, as a list so that it moves like the other cards. Empty when the
  // commander is somewhere else, or the deck has none.
  command: string[];
  // How many times the commander was cast from the command zone.
  casts: number;
  // The places in `battlefield` of the permanents that are tapped.
  tapped: number[];
};

export type Zone = "hand" | "battlefield" | "graveyard" | "command";

// What a card does when you play it: a land is played as your land drop, a permanent stays on the battlefield, and a
// spell, an instant or a sorcery, resolves and goes to the graveyard.
export type Kind = "land" | "permanent" | "spell";

// The kind of a card from its type line. A card with two faces counts as its front face, as the rest of the app
// does, so "Sorcery // Land" is a spell, unless `back` says that it is showing its back. A card with no type line yet
// is taken to be a permanent.
export function cardKind(typeLine: string | null | undefined, back = false): Kind {
  if (!typeLine) return "permanent";
  const faces = typeLine.split("//");
  // The card types are what comes before the dash. A subtype after it, such as the Land of "Artifact — Land", isn't
  // a type.
  const types = ((back && faces[1]) || faces[0]).split("—")[0];
  if (/\bLand\b/.test(types)) return "land";
  if (/\b(Instant|Sorcery)\b/.test(types)) return "spell";
  return "permanent";
}

// Starts the game from a kept hand, with the commander in the command zone. The first turn begins: if you are on the
// draw you take its card, when the library has one.
export function startGame(opening: Opening, onThePlay: boolean, commander: string | null = null): Game {
  if (!opening.kept) throw new Error("The hand has to be kept before the game starts.");
  const game: Game = { hand: [...opening.hand], library: [...opening.library], battlefield: [], graveyard: [], turn: 1, onThePlay, landDrops: 0, command: commander ? [commander] : [], casts: 0, tapped: [] };
  return onThePlay || !canDraw(game) ? game : draw(game);
}

export const canDraw = (game: Game): boolean => game.library.length > 0;

// Takes the top card of the library into the hand.
export function draw(game: Game): Game {
  if (!canDraw(game)) throw new Error("The library is empty.");
  const [top, ...library] = game.library;
  return { ...game, hand: [...game.hand, top], library };
}

// Begins the next turn: your permanents untap, the land drop comes back and you draw. With an empty library nothing is
// drawn, which in a real game would lose it for you.
export function nextTurn(game: Game): Game {
  const next = { ...game, turn: game.turn + 1, landDrops: 0, tapped: [] };
  return canDraw(next) ? draw(next) : next;
}

// Taps the permanent at `index` of the battlefield, or untaps it if it is tapped. What tapping it does is up to you.
export function toggleTapped(game: Game, index: number): Game {
  if (!Number.isInteger(index) || index < 0 || index >= game.battlefield.length) throw new Error(`There is no card ${index} on the battlefield.`);
  const tapped = game.tapped.includes(index) ? game.tapped.filter((i) => i !== index) : [...game.tapped, index];
  return { ...game, tapped };
}

// The tapped places once the card at `index` has left the battlefield: the cards after it move up one place.
const tappedWithout = (tapped: readonly number[], index: number) => tapped.filter((i) => i !== index).map((i) => (i > index ? i - 1 : i));

// Moves the card at `index` of one zone to the end of another. A card that arrives on the battlefield or in the
// graveyard goes to the end of that list, and one that goes back to the hand to the end of the hand.
export function moveCard(game: Game, from: Zone, index: number, to: Zone): Game {
  if (from === to) throw new Error("A card can't move to the zone it is in.");
  const source = game[from];
  if (!Number.isInteger(index) || index < 0 || index >= source.length) throw new Error(`There is no card ${index} in the ${from}.`);
  const moved = { ...game, [from]: source.filter((_, i) => i !== index), [to]: [...game[to], source[index]] };
  return from === "battlefield" ? { ...moved, tapped: tappedWithout(game.tapped, index) } : moved;
}

// Where a card taken from the library goes.
export type Fetched = "hand" | "battlefield" | "graveyard";

// Takes the card at `index` of the library, as a search of it does, to the hand, the battlefield or the graveyard,
// where it arrives last. The card isn't played from the hand, so a land taken onto the battlefield doesn't use the
// land drop. The rest of the library keeps its order; the shuffle that follows a search is `shuffleLibrary`.
export function takeFromLibrary(game: Game, index: number, to: Fetched): Game {
  if (to !== "hand" && to !== "battlefield" && to !== "graveyard") throw new Error(`A card from the library can't go to the ${to}.`);
  if (!Number.isInteger(index) || index < 0 || index >= game.library.length) throw new Error(`There is no card ${index} in the library.`);
  return { ...game, library: game.library.filter((_, i) => i !== index), [to]: [...game[to], game.library[index]] };
}

// Takes the card at `index` of the library, shuffles the rest and puts the card on top, as a Vampiric Tutor does. It is
// the next card you draw.
export function takeToTop(game: Game, index: number, random: Random): Game {
  if (!Number.isInteger(index) || index < 0 || index >= game.library.length) throw new Error(`There is no card ${index} in the library.`);
  const rest = game.library.filter((_, i) => i !== index);
  return { ...game, library: [game.library[index], ...shuffled(rest, random)] };
}

// Shuffles the library, every order as likely as any other.
export function shuffleLibrary(game: Game, random: Random): Game {
  return { ...game, library: shuffled(game.library, random) };
}

// Where a card looked at on top of the library can go: back on top or to the bottom of the library, or to a zone.
export type Place = "top" | "bottom" | "hand" | "battlefield" | "graveyard";
export const PLACES: readonly Place[] = ["top", "bottom", "hand", "battlefield", "graveyard"];

// What is done with one of the cards on top: `index` is its place in the library as it is now (0 is the top card), and
// `to` is where it goes.
export type Look = { index: number; to: Place };

// Looks at the top cards of the library and puts each one somewhere, as a scry, a surveil or a Dig Through Time does.
// `plan` has an entry for each of the top cards, in the order they go: the cards that stay on top go back in that
// order, the first of them on top, and the cards sent to the bottom go in that order too, the last of them at the very
// bottom. A card sent to a zone arrives last in it, in plan order. The rest of the library isn't touched, and nothing
// is shuffled. The cards aren't played, so a land put onto the battlefield doesn't use the land drop.
export function arrangeTop(game: Game, plan: Look[]): Game {
  const n = plan.length;
  if (n === 0) throw new Error("There are no cards to look at.");
  if (n > game.library.length) throw new Error(`The library has ${game.library.length} cards, not ${n}.`);
  const seen = new Set<number>();
  for (const { index, to } of plan) {
    if (!PLACES.includes(to)) throw new Error(`A card from the library can't go to the ${to}.`);
    if (!Number.isInteger(index) || index < 0 || index >= n || seen.has(index)) throw new Error(`The plan has to name each of the top ${n} cards once.`);
    seen.add(index);
  }
  const at = (place: Place) => plan.filter((look) => look.to === place).map((look) => game.library[look.index]);
  return {
    ...game,
    library: [...at("top"), ...game.library.slice(n), ...at("bottom")],
    hand: [...game.hand, ...at("hand")],
    battlefield: [...game.battlefield, ...at("battlefield")],
    graveyard: [...game.graveyard, ...at("graveyard")],
  };
}

// Puts the card at `index` of a zone on top of the library or on the bottom of it, as Brainstorm does with a card from
// the hand. It becomes the next card you draw, or the last.
export function putOnLibrary(game: Game, from: Zone, index: number, end: "top" | "bottom"): Game {
  if (end !== "top" && end !== "bottom") throw new Error(`A card can't go to the ${end} of the library.`);
  if (from !== "hand" && from !== "battlefield" && from !== "graveyard") throw new Error(`A card can't come from the ${from}.`);
  const source = game[from];
  if (!Number.isInteger(index) || index < 0 || index >= source.length) throw new Error(`There is no card ${index} in the ${from}.`);
  const card = source[index];
  const moved = { ...game, [from]: source.filter((_, i) => i !== index), library: end === "top" ? [card, ...game.library] : [...game.library, card] };
  return from === "battlefield" ? { ...moved, tapped: tappedWithout(game.tapped, index) } : moved;
}

// Plays the card at `index` of the hand by its kind. A land counts as a land drop.
export function play(game: Game, index: number, kind: Kind): Game {
  const moved = moveCard(game, "hand", index, kind === "spell" ? "graveyard" : "battlefield");
  return kind === "land" ? { ...moved, landDrops: moved.landDrops + 1 } : moved;
}

// Casts the commander from the command zone. A permanent stays on the battlefield, and a spell, which is the back of
// some modal double-faced commanders, goes to the graveyard. Casting it from the hand is `play`, and isn't counted.
export function castCommander(game: Game, kind: Kind): Game {
  const moved = moveCard(game, "command", 0, kind === "spell" ? "graveyard" : "battlefield");
  return { ...moved, casts: moved.casts + 1 };
}

// What the next cast from the command zone costs on top of the commander's own cost: {2} for each cast before it
// (rule 903.8). It is only shown; nothing here pays for a card.
export const commanderTax = (game: Game): number => game.casts * 2;

// The double-faced cards showing their back are kept by name: only basic lands come in numbers, and none has a back,
// so a name stands for one card. This is which of them still show it after a move from `before` to `after`. A card
// that changes zones comes front side up, except a modal double-faced card put onto the battlefield from the hand or
// the command zone, where the side showing is the face that was played.
export function turnedAfter(turned: readonly string[], before: Game, after: Game, isModal: (name: string) => boolean): string[] {
  const zones = ["hand", "library", "battlefield", "graveyard", "command"] as const;
  const zoneOf = (game: Game, name: string) => zones.find((zone) => game[zone].includes(name));
  return turned.filter((name) => {
    const from = zoneOf(before, name);
    const to = zoneOf(after, name);
    return from === to || ((from === "hand" || from === "command") && to === "battlefield" && isModal(name));
  });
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
