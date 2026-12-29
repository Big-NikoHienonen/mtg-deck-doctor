import { useEffect, useRef, useState, type CSSProperties, type HTMLAttributes, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { getCardInfoBatch, getDeck, UNREACHABLE, type CardFace, type CardInfo, type Deck, type ImageVersion } from "./api";
import FlipButton from "./FlipButton";
import FlipCard from "./FlipCard";
import { LAND_DROPS, PLACES, arrangeTop, battlefieldOf, canDraw, cardKind, castCommander, colorsOnBattlefield, commanderTax, draw, moveCard, nextTurn, overLandDrop, play, putOnLibrary, shuffleLibrary, startGame, takeFromLibrary, takeToTop, toggleTapped, turnedAfter, type Fetched, type Game, type Place, type Zone } from "./game";
import { clampCount, isUntouched, lookNote, moveRow, resizeLook, setPlace, startLook, summarize, type LookRow } from "./look";
import ManaCost from "./ManaCost";
import ManaPips from "./ManaPips";
import { HAND_SIZE, bottomCount, canMulligan, deal, keep, keepSize, mulligan, secureRandom, type Opening } from "./opening";
import { placePreview, previewSize, type Box, type Prefer } from "./preview";
import { cardImageUrl } from "./printings";
import { filterEntries, libraryEntries, typeCounts, type LibraryEntry } from "./search";
import "./arena.css";

const cards = (n: number) => `${n} ${n === 1 ? "card" : "cards"}`;
const now = () => performance.now();

// A card looked at closely: the zone it is in and its place in that zone's list as the page shows it. The opening
// hand, before the game, is a zone of its own, and so are the command zone, the list of a library search and the
// cards looked at on top of the library.
type ZoomState = { zone: Zone | "opening" | "command" | "library" | "look"; pos: number };
// A card of a zone: its name, and its place in the zone's list in the game.
type Entry = { name: string; index: number };
type ZoomAction = { label: string; primary?: boolean; run: () => void };
// The game as it was before a move, for undo.
type Snapshot = { game: Game; note: string; turned: string[] };
// A library search while it is open: what is typed and the type chosen to narrow the list, and the cards taken so far.
type Taken = { name: string; to: Fetched };
type SearchState = { query: string; type: string | null; took: Taken[] };

const ZONE_LABEL: Record<ZoomState["zone"], string> = { opening: "Hand", hand: "Hand", battlefield: "Battlefield", graveyard: "Graveyard", command: "Command zone", library: "Library", look: "Top of library" };
const PLACE_LABEL: Record<Place, string> = { top: "Top", bottom: "Bottom", hand: "Hand", battlefield: "Battlefield", graveyard: "Graveyard" };
// How many cards a look at the top starts with, and the most that the next look starts with after one: a look at a
// few cards is likely to be repeated (Sensei's Top), and a look at most of the library is not.
const LOOK_START = 3;
const LOOK_REMEMBERED = 10;
const TAKEN_TO: Record<Fetched, string> = { hand: "to your hand", battlefield: "onto the battlefield", graveyard: "to the graveyard" };

// What was taken, for a message: "Sol Ring to your hand, Forest ×2 onto the battlefield". A message with more than
// `max` of them says how many cards instead.
function tookText(took: Taken[], max = Infinity): string {
  const groups = new Map<string, { taken: Taken; n: number }>();
  for (const t of took) {
    const key = `${t.to}|${t.name}`;
    const group = groups.get(key);
    if (group) group.n++;
    else groups.set(key, { taken: t, n: 1 });
  }
  if (groups.size > max) return `${took.length} cards`;
  return [...groups.values()].map(({ taken, n }) => `${taken.name}${n > 1 ? ` ×${n}` : ""} ${TAKEN_TO[taken.to]}`).join(", ");
}

// How long the pointer rests on a card before its preview shows, so that sweeping across the hand doesn't flicker.
const HOVER_DELAY = 120;
// How long a finger is held on a card to look at it, and how far it may move meanwhile.
const HOLD_MS = 450;
const HOLD_SLOP = 10;
// The large view ignores taps for this long after it opens, so the finger that opened it can't press a button in it.
const SETTLE_MS = 350;

// The table: a deck's opening hand, and then a game played alone. The deck's 99 cards are shuffled and seven are
// drawn; you keep the hand or mulligan, as often as you like (opening.ts). Once you keep, the game starts at turn 1,
// and you draw, play cards and move them to the graveyard by hand (game.ts). The commander waits in the command zone:
// you cast it from there and can send it back, and the zone shows the commander tax. A click on a permanent taps or
// untaps it; a right click, or a held finger, opens the large view with what else can be done.
// You can search the library for a card and take it to your hand or the battlefield (search.ts lists and filters it),
// look at the top cards of the library and decide where each goes (look.ts), and put a card back on the library.
// A double-faced card can be turned over wherever it is. On the battlefield that is a move; a modal one turned over in
// the hand or the command zone is played as its back.
export default function ArenaTable() {
  const { deckId } = useParams<{ deckId: string }>();
  // undefined while it loads, null if there is no such deck among yours.
  const [deck, setDeck] = useState<Deck | null | undefined>(undefined);
  const [info, setInfo] = useState<Record<string, CardInfo> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState<Opening | null>(null);
  // How many hands were dealt, so the cards of a new one arrive with their own animation.
  const [deals, setDeals] = useState(0);
  // The places in the hand chosen for the bottom while choosing; null when not choosing.
  const [bottom, setBottom] = useState<number[] | null>(null);
  // Chosen before the hand is kept, since it changes which hand is worth keeping.
  const [onThePlay, setOnThePlay] = useState(false);
  // The game once the hand is kept, what happened last, and the games before it, for undo.
  const [game, setGame] = useState<Game | null>(null);
  const [note, setNote] = useState("");
  const [past, setPast] = useState<Snapshot[]>([]);
  // The double-faced cards showing their back, by name (turnedAfter in game.ts).
  const [turned, setTurned] = useState<string[]>([]);
  const [zoom, setZoom] = useState<ZoomState | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  // The library search, while it is open, and what opened it.
  const [search, setSearch] = useState<SearchState | null>(null);
  const searchOpener = useRef<HTMLElement | null>(null);
  // A look at the top of the library, while it is open: a row for each card, in the order they go. The number of cards
  // it was last opened with is kept for the next time, if it was small.
  const [look, setLook] = useState<LookRow[] | null>(null);
  const [lookCount, setLookCount] = useState(LOOK_START);
  const lookOpener = useRef<HTMLElement | null>(null);
  // The card the mouse rests on, and where it is, for the large preview beside it.
  const [hover, setHover] = useState<{ name: string; box: Box; prefer: Prefer } | null>(null);
  const hoverTimer = useRef(0);
  // A finger held on a card: the timer, where it went down, and whether it has already opened the card.
  const hold = useRef({ timer: 0, x: 0, y: 0, fired: false });

  // The table has room for seven cards across.
  useEffect(() => {
    const page = document.querySelector("main.page");
    page?.classList.add("ar-wide");
    return () => page?.classList.remove("ar-wide");
  }, []);

  useEffect(() => {
    if (!deckId) return;
    let stale = false;
    setDeck(undefined);
    setInfo(null);
    setOpening(null);
    setBottom(null);
    setGame(null);
    setPast([]);
    setNote("");
    setTurned([]);
    setZoom(null);
    setSearch(null);
    setLook(null);
    setError(null);
    (async () => {
      try {
        const found = await getDeck(deckId);
        if (stale) return;
        setDeck(found);
        if (!found) return;
        // The art comes from the card's Scryfall id, which the backend's card cache knows.
        const names = Array.from(new Set(found.commander ? [...found.cards, found.commander] : found.cards));
        const result = await getCardInfoBatch(names);
        if (stale) return;
        setInfo(result.info);
        if (found.cards.length >= HAND_SIZE) {
          setOpening(deal(found.cards, secureRandom));
          setDeals(1);
        }
      } catch {
        if (!stale) setError(UNREACHABLE);
      }
    })();
    return () => {
      stale = true;
    };
  }, [deckId]);

  const isModal = (name: string) => !!info?.[name]?.modal;
  // What a card is on the battlefield is the side it shows. In the hand and the command zone only a modal card can be
  // played as its back.
  const fieldKind = (name: string, showing = turned) => cardKind(info?.[name]?.typeLine, showing.includes(name));
  const handKind = (name: string) => cardKind(info?.[name]?.typeLine, turned.includes(name) && isModal(name));
  // The name of one side of a card.
  const sideName = (name: string, back: boolean) => (back && info?.[name]?.name?.split(" // ")[1]) || name;
  // The battlefield is shown as the lands, then everything else. `fieldOrder` is that order, as places in the list.
  function fieldRows(of: Game, showing: string[]) {
    const lands = battlefieldOf(of, "land", (name) => fieldKind(name, showing));
    const landPlaces = new Set(lands);
    return { lands, others: of.battlefield.map((_, i) => i).filter((i) => !landPlaces.has(i)) };
  }
  const { lands: fieldLands, others: fieldOthers } = game ? fieldRows(game, turned) : { lands: [], others: [] };
  const fieldOrder = [...fieldLands, ...fieldOthers];

  // The library search: what the library holds, by name, narrowed by what is typed and the type chosen.
  const typeLineOf = (name: string) => info?.[name]?.typeLine;
  const searchAll = game && search ? libraryEntries(game.library) : [];
  const searchList = search ? filterEntries(searchAll, search.query, search.type, typeLineOf) : [];

  // The cards of a zone in the order they are shown, which is the order the arrows of the large view walk.
  function entriesOf(zone: ZoomState["zone"]): Entry[] {
    if (zone === "opening") return (opening?.hand ?? []).map((name, index) => ({ name, index }));
    // Before the game the commander is in the command zone; in it, it may have left.
    if (zone === "command") return (game ? game.command : deck?.commander ? [deck.commander] : []).map((name, index) => ({ name, index }));
    if (zone === "library") return searchList.map((e) => ({ name: e.name, index: e.index }));
    // The cards looked at, in the order of the rows; an entry's index is its row.
    if (zone === "look") return (look ?? []).map((row, index) => ({ name: game?.library[row.index] ?? "", index }));
    if (!game) return [];
    if (zone === "hand") return game.hand.map((name, index) => ({ name, index }));
    if (zone === "battlefield") return fieldOrder.map((index) => ({ name: game.battlefield[index], index }));
    // The newest card is on top, so it comes first.
    return game.graveyard.map((name, index) => ({ name, index })).reverse();
  }

  // While a card is looked at closely: Escape closes, and the arrows move between the cards of its zone.
  const zoomCount = zoom ? entriesOf(zoom.zone).length : 0;
  const countRef = useRef(0);
  useEffect(() => {
    countRef.current = zoomCount;
  });
  const zoomOpen = zoom !== null;
  useEffect(() => {
    if (!zoomOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeZoom();
      else if (e.key === "ArrowRight") setZoom((z) => (z ? { ...z, pos: Math.min(z.pos + 1, countRef.current - 1) } : z));
      else if (e.key === "ArrowLeft") setZoom((z) => (z ? { ...z, pos: Math.max(z.pos - 1, 0) } : z));
    };
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [zoomOpen]);

  function openZoom(zone: ZoomState["zone"], pos: number, from: HTMLElement) {
    opener.current = from;
    setZoom({ zone, pos });
  }

  function closeZoom() {
    setZoom(null);
    opener.current?.focus({ preventScroll: true });
  }

  // ---- looking at a card without playing it. A mouse resting on a card shows it large beside the card, a right
  // click or a finger held on it opens the large view, and so does the keyboard focus with a preview.

  function hidePreview() {
    window.clearTimeout(hoverTimer.current);
    setHover(null);
  }

  function showPreview(name: string, el: HTMLElement, prefer: Prefer, delay: number) {
    window.clearTimeout(hoverTimer.current);
    hoverTimer.current = window.setTimeout(() => {
      // The card may have been played in the meantime.
      if (!el.isConnected) return;
      const r = el.getBoundingClientRect();
      setHover({ name, box: { left: r.left, top: r.top, right: r.right, bottom: r.bottom }, prefer });
    }, delay);
  }

  // What a card on the table does besides its click. `open` shows the large view of the card. The cards of the hand
  // and the battlefield are `holdable`: a click plays or taps them, so a finger held on one opens it instead.
  function cardEvents(name: string, prefer: Prefer, open: (from: HTMLElement) => void, holdable = false): HTMLAttributes<HTMLElement> {
    const events: HTMLAttributes<HTMLElement> = {
      onPointerEnter: (e) => {
        if (e.pointerType === "mouse") showPreview(name, e.currentTarget, prefer, HOVER_DELAY);
      },
      onPointerLeave: hidePreview,
      onFocus: (e) => {
        if (e.currentTarget.matches(":focus-visible")) showPreview(name, e.currentTarget, prefer, 0);
      },
      onBlur: hidePreview,
      onContextMenu: (e) => {
        e.preventDefault();
        hidePreview();
        open(e.currentTarget);
      },
    };
    if (!holdable) return events;
    const h = hold.current;
    return {
      ...events,
      onPointerDown: (e) => {
        window.clearTimeout(h.timer);
        h.timer = 0;
        h.fired = false;
        if (e.pointerType === "mouse") return;
        const el = e.currentTarget;
        h.x = e.clientX;
        h.y = e.clientY;
        h.timer = window.setTimeout(() => {
          h.timer = 0;
          h.fired = true;
          open(el);
        }, HOLD_MS);
      },
      onPointerMove: (e) => {
        if (h.timer && Math.hypot(e.clientX - h.x, e.clientY - h.y) > HOLD_SLOP) {
          window.clearTimeout(h.timer);
          h.timer = 0;
        }
      },
      onPointerUp: () => {
        window.clearTimeout(h.timer);
        h.timer = 0;
      },
      onPointerCancel: () => {
        window.clearTimeout(h.timer);
        h.timer = 0;
      },
      // A hold that opened the card isn't a tap: the touch that ends it must not click the card, or the card it
      // opened.
      onTouchEnd: (e) => {
        if (h.fired) e.preventDefault();
      },
      onClickCapture: (e) => {
        if (h.fired) {
          h.fired = false;
          e.preventDefault();
          e.stopPropagation();
        }
      },
    };
  }

  // A move, a new hand or the large view takes the preview away: the card it shows may be gone.
  useEffect(() => {
    hidePreview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game, opening, zoomOpen]);

  // Scrolling moves the cards from under the preview.
  const hovering = hover !== null;
  useEffect(() => {
    if (!hovering) return;
    const hide = () => hidePreview();
    window.addEventListener("scroll", hide, { passive: true, capture: true });
    return () => window.removeEventListener("scroll", hide, { capture: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hovering]);

  function restart() {
    if (!deck) return;
    setOpening(deal(deck.cards, secureRandom));
    setDeals((n) => n + 1);
    setBottom(null);
    setGame(null);
    setPast([]);
    setNote("");
    setTurned([]);
    setZoom(null);
    setSearch(null);
    setLook(null);
  }

  function takeMulligan() {
    if (!opening) return;
    setOpening(mulligan(opening, secureRandom));
    setDeals((n) => n + 1);
    setBottom(null);
    setTurned([]);
  }

  // The kept hand becomes a game, which begins at turn 1.
  function begin(kept: Opening) {
    const started = startGame(kept, onThePlay, deck?.commander);
    const drew = started.hand.length > kept.hand.length;
    setOpening(kept);
    setGame(started);
    setPast([]);
    setBottom(null);
    setZoom(null);
    // A card turned over to be read, and then put on the bottom, is front side up again when it is drawn.
    setTurned((showing) => showing.filter((name) => !started.library.includes(name)));
    setNote(onThePlay ? "Turn 1. You're on the play, so you skip the draw." : drew ? `Turn 1. You drew ${started.hand[started.hand.length - 1]}.` : "Turn 1. Your library is empty, so you drew nothing.");
  }

  function keepHand() {
    if (!opening) return;
    // A hand that needs no card on the bottom is kept at once; otherwise the cards for the bottom are chosen first.
    if (bottomCount(opening.mulligans) === 0) begin(keep(opening, []));
    else setBottom([]);
  }

  function toggleBottom(index: number) {
    if (!opening) return;
    const need = bottomCount(opening.mulligans);
    setBottom((chosen) => {
      if (!chosen) return chosen;
      if (chosen.includes(index)) return chosen.filter((i) => i !== index);
      return chosen.length < need ? [...chosen, index] : chosen;
    });
  }

  function confirmBottom() {
    if (!opening || !bottom) return;
    begin(keep(opening, bottom));
  }

  // Makes a move in the game, keeping the game before it for undo.
  function commit(next: Game, message: string) {
    if (!game) return;
    setPast((p) => [...p, { game, note, turned }]);
    setTurned(turnedAfter(turned, game, next, isModal));
    setGame(next);
    setNote(message);
    setZoom(null);
  }

  function undo() {
    const last = past[past.length - 1];
    if (!last) return;
    setGame(last.game);
    setTurned(last.turned);
    setNote(last.note);
    setPast(past.slice(0, -1));
    setZoom(null);
  }

  // ---- turning a double-faced card over. Anywhere but the battlefield it is only a look at the other side. There the
  // side showing is what the card is, so it is a move, which Undo takes back.

  function turnOver(name: string) {
    const next = turned.includes(name) ? turned.filter((n) => n !== name) : [...turned, name];
    setTurned(next);
    if (!game || !game.battlefield.includes(name)) return;
    setPast((p) => [...p, { game, note, turned }]);
    setNote(next.includes(name) ? `Turned ${name} over to ${sideName(name, true)}.` : `${name} is front side up again.`);
    // Its type may change, and with it its row: the large view stays on the card.
    if (zoom?.zone === "battlefield") {
      const rows = fieldRows(game, next);
      setZoom({ zone: "battlefield", pos: [...rows.lands, ...rows.others].indexOf(fieldOrder[zoom.pos]) });
    }
  }

  // ---- searching the library. Each card taken is a move of its own, so Undo takes them back one at a time, and the
  // search stays open for the next card. Closing it shuffles the library if a card was taken, as the rules say. Putting
  // a card on top is the exception: the library is shuffled first, so it ends the search.

  function openSearch(from: HTMLElement) {
    searchOpener.current = from;
    setSearch({ query: "", type: null, took: [] });
  }

  function takeCard(index: number, to: Fetched) {
    if (!game || !search) return;
    const name = game.library[index];
    commit(takeFromLibrary(game, index, to), `Took ${name} from your library ${TAKEN_TO[to]}.`);
    setSearch({ ...search, took: [...search.took, { name, to }] });
  }

  function closeSearch() {
    if (!search) return;
    if (game && search.took.length > 0) {
      commit(shuffleLibrary(game, secureRandom), `Searched your library: ${tookText(search.took, 5)}. Library shuffled.`);
    }
    setSearch(null);
    searchOpener.current?.focus({ preventScroll: true });
  }

  // One move, which covers the shuffle that the cards taken before it would have got on closing.
  function takeCardToTop(index: number) {
    if (!game || !search) return;
    const name = game.library[index];
    const message =
      search.took.length > 0
        ? `Searched your library: ${tookText(search.took, 5)}. Shuffled, then put ${name} on top.`
        : `Searched your library, shuffled it and put ${name} on top.`;
    commit(takeToTop(game, index, secureRandom), message);
    setSearch(null);
    searchOpener.current?.focus({ preventScroll: true });
  }

  // A shuffle on its own, for a card that says to shuffle without searching.
  function shuffleNow() {
    if (!game) return;
    commit(shuffleLibrary(game, secureRandom), "Shuffled your library.");
  }

  function undoTake() {
    if (!search || search.took.length === 0) return;
    undo();
    setSearch({ ...search, took: search.took.slice(0, -1) });
  }

  // ---- looking at the top of the library. Nothing moves until Done, which is one move that Undo takes back. Cancel, and
  // Escape, leave the library as it was. Looking doesn't shuffle.

  function openLook(from: HTMLElement) {
    if (!game || game.library.length === 0) return;
    lookOpener.current = from;
    setLook(startLook(clampCount(lookCount, game.library.length)));
  }

  function lookAt(count: number) {
    if (!game || !look) return;
    const n = clampCount(count, game.library.length);
    setLookCount(n <= LOOK_REMEMBERED ? n : LOOK_START);
    setLook(resizeLook(look, n));
  }

  function setLookPlace(pos: number, to: Place) {
    setLook((rows) => rows && setPlace(rows, pos, to));
  }

  function moveLookRow(pos: number, by: -1 | 1) {
    setLook((rows) => rows && moveRow(rows, pos, by));
  }

  function closeLook(apply: boolean) {
    if (!look) return;
    if (apply && game && !isUntouched(look)) commit(arrangeTop(game, look), lookNote(look, (i) => game.library[i]));
    setLook(null);
    lookOpener.current?.focus({ preventScroll: true });
  }

  // While a look is open: Escape closes it without changing anything, and the page behind it doesn't scroll.
  const closeLookRef = useRef(closeLook);
  useEffect(() => {
    closeLookRef.current = closeLook;
  });
  const lookOpen = look !== null;
  useEffect(() => {
    if (!lookOpen) return;
    const onKey = (e: KeyboardEvent) => {
      // A card looked at closely from the list has its own keys.
      if (document.querySelector(".ar-zoom")) return;
      if (e.key === "Escape") closeLookRef.current(false);
    };
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [lookOpen]);

  // While the search is open: Escape clears what is typed, and then closes it, and Cmd+Z or Ctrl+Z takes back the last
  // card taken. The page behind it doesn't scroll.
  const closeSearchRef = useRef(closeSearch);
  const undoTakeRef = useRef(undoTake);
  useEffect(() => {
    closeSearchRef.current = closeSearch;
    undoTakeRef.current = undoTake;
  });
  const searchOpen = search !== null;
  useEffect(() => {
    if (!searchOpen) return;
    const onKey = (e: KeyboardEvent) => {
      // A card looked at closely from the list has its own keys.
      if (document.querySelector(".ar-zoom")) return;
      const typing = e.target instanceof HTMLInputElement;
      if (e.key === "Escape") {
        if (typing && (e.target as HTMLInputElement).value) setSearch((s) => (s ? { ...s, query: "" } : s));
        else closeSearchRef.current();
      } else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "z" && !typing) {
        e.preventDefault();
        undoTakeRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [searchOpen]);

  // Cmd+Z or Ctrl+Z takes back the last move, unless the large view or the library search is open.
  const undoRef = useRef(undo);
  useEffect(() => {
    undoRef.current = undo;
  });
  const playing = game !== null;
  useEffect(() => {
    if (!playing) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "z" && !document.querySelector(".ar-zoom, .ar-search")) {
        e.preventDefault();
        undoRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [playing]);

  function takeNextTurn() {
    if (!game) return;
    const next = nextTurn(game);
    const drew = next.hand.length > game.hand.length;
    commit(next, `Turn ${next.turn}. ${drew ? `You drew ${next.hand[next.hand.length - 1]}.` : "Your library is empty, so you drew nothing."}`);
  }

  function drawCard() {
    if (!game || !canDraw(game)) return;
    const next = draw(game);
    commit(next, `You drew ${next.hand[next.hand.length - 1]}.`);
  }

  function playCard(index: number) {
    if (!game) return;
    const card = game.hand[index];
    const name = sideName(card, turned.includes(card) && isModal(card));
    const kind = handKind(card);
    const next = play(game, index, kind);
    commit(
      next,
      kind === "spell"
        ? `Cast ${name}. It went to the graveyard.`
        : kind === "land" && overLandDrop(next)
          ? `Played ${name}. That's land ${next.landDrops} this turn, past the land drop.`
          : `Played ${name}.`,
    );
  }

  function moveTo(from: Zone, index: number, to: Zone, message: string) {
    if (game) commit(moveCard(game, from, index, to), message);
  }

  // Taps or untaps a permanent. It is a move like any other, so Undo takes it back.
  function tap(place: number) {
    if (!game) return;
    const name = game.battlefield[place];
    commit(toggleTapped(game, place), `${game.tapped.includes(place) ? "Untapped" : "Tapped"} ${sideName(name, turned.includes(name))}.`);
  }

  // Casts the commander as the side it is showing.
  function castNow() {
    if (!game || game.command.length === 0) return;
    const name = game.command[0];
    const tax = commanderTax(game);
    const shown = sideName(name, turned.includes(name) && isModal(name));
    commit(castCommander(game, handKind(name)), `Cast ${shown} from the command zone${tax ? `, with ${tax} commander tax` : ""}.`);
  }

  // The commander can go back to the command zone from wherever it is in sight.
  function toCommandZone(from: Zone, index: number, name: string, primary = false): ZoomAction[] {
    if (name !== deck?.commander) return [];
    return [{ label: "To command zone", primary, run: () => moveTo(from, index, "command", `${name} returned to the command zone.`) }];
  }

  // Puts a card of a zone back on the library, as Brainstorm puts back two cards of the hand.
  function putBack(from: Zone, index: number, name: string): ZoomAction[] {
    return [
      { label: "To top of library", run: () => game && commit(putOnLibrary(game, from, index, "top"), `Put ${name} on top of your library.`) },
      { label: "To bottom of library", run: () => game && commit(putOnLibrary(game, from, index, "bottom"), `Put ${name} on the bottom of your library.`) },
    ];
  }

  // What can be done with the card looked at closely.
  function actionsFor(zone: ZoomState["zone"], entry: Entry): ZoomAction[] | undefined {
    if (!game || zone === "opening") return undefined;
    if (zone === "command") return [{ label: "Cast commander", primary: true, run: castNow }];
    const { name, index } = entry;
    if (zone === "look") {
      const labels: Record<Place, string> = { top: "On top", bottom: "To bottom", hand: "To hand", battlefield: "To battlefield", graveyard: "To graveyard" };
      const now = look?.[index]?.to;
      // The choice made so far is the highlighted one. Choosing closes the large view, back to the list.
      return PLACES.map((to) => ({
        label: labels[to],
        primary: to === now,
        run: () => {
          setLookPlace(index, to);
          closeZoom();
        },
      }));
    }
    if (zone === "library") {
      return [
        { label: "To hand", primary: true, run: () => takeCard(index, "hand") },
        { label: "To battlefield", run: () => takeCard(index, "battlefield") },
        { label: "To graveyard", run: () => takeCard(index, "graveyard") },
        { label: "Shuffle, then on top", run: () => takeCardToTop(index) },
      ];
    }
    if (zone === "hand") {
      const kind = handKind(name);
      const actions: ZoomAction[] = [{ label: kind === "land" ? "Play land" : kind === "spell" ? "Cast" : "Play", primary: true, run: () => playCard(index) }];
      if (kind !== "permanent") actions.push({ label: kind === "land" ? "Onto battlefield, no land drop" : "Onto battlefield", run: () => moveTo("hand", index, "battlefield", `${name} is on the battlefield.`) });
      actions.push({ label: "Discard", run: () => moveTo("hand", index, "graveyard", `Discarded ${name}.`) });
      return [...actions, ...toCommandZone("hand", index, name), ...putBack("hand", index, name)];
    }
    if (zone === "battlefield") {
      return [
        ...toCommandZone("battlefield", index, name, true),
        { label: "Back to hand", run: () => moveTo("battlefield", index, "hand", `${name} went back to your hand.`) },
        { label: "To graveyard", run: () => moveTo("battlefield", index, "graveyard", `${name} went to the graveyard.`) },
        ...putBack("battlefield", index, name),
      ];
    }
    return [
      ...toCommandZone("graveyard", index, name, true),
      { label: "Back to hand", run: () => moveTo("graveyard", index, "hand", `${name} returned to your hand.`) },
      { label: "Onto battlefield", run: () => moveTo("graveyard", index, "battlefield", `${name} returned to the battlefield.`) },
      ...putBack("graveyard", index, name),
    ];
  }

  if (error) return <div className="ar ar-note"><p className="ar-error">{error}</p><Link to="/arena" className="ar-link">← Arena</Link></div>;
  if (deck === undefined) return <div className="ar ar-note ar-muted" role="status">Loading…</div>;
  if (deck === null) {
    return (
      <div className="ar ar-note">
        <p>There is no deck of yours at this address.</p>
        <Link to="/arena" className="ar-link">← Arena</Link>
      </div>
    );
  }
  if (deck.cards.length < HAND_SIZE) {
    return (
      <div className="ar ar-note">
        <p>This deck has {cards(deck.cards.length)} besides the commander. It needs at least {HAND_SIZE} to draw a hand.</p>
        <Link to={`/decks/${deck.id}`} className="ar-link">← Back to the deck</Link>
      </div>
    );
  }

  const title = deck.name || deck.commander || "Your deck";
  const faceOf = (name: string): CardFace => (turned.includes(name) ? "back" : "front");
  // A card's picture, on the side it is showing. A card with a back turns over when that changes.
  const picture = (name: string, version: ImageVersion = "normal", lazy = false) => (
    <FlipCard name={name} hasBack={info?.[name]?.hasBack} face={faceOf(name)}>
      {(face) => <Face name={name} src={cardImageUrl(info?.[name]?.id, deck.printings[name], version, face)} lazy={lazy} />}
    </FlipCard>
  );
  const thumb = (name: string) => picture(name, "small", true);
  const flipButton = (name: string) => (info?.[name]?.hasBack ? <FlipButton name={name} className="flip-on-card" face={faceOf(name)} onFlip={() => turnOver(name)} /> : null);
  // What a card with a flip button over it does: the preview follows the pointer over the two of them together, so
  // those events go on the box around them and the rest on the card.
  const split = ({ onPointerEnter, onPointerLeave, ...card }: HTMLAttributes<HTMLElement>) => ({ box: { onPointerEnter, onPointerLeave }, card });
  const phase = game ? "playing" : !opening ? "loading" : bottom ? "bottoming" : "deciding";
  const need = opening ? bottomCount(opening.mulligans) : 0;
  const handNames = game ? game.hand : (opening?.hand ?? []);
  const library = game ? game.library.length : opening ? opening.library.length : deck.cards.length;
  const colors = game ? colorsOnBattlefield(game, (name) => info?.[name]?.producedMana) : [];
  const zoomEntry = zoom ? entriesOf(zoom.zone)[zoom.pos] : undefined;
  const topOfGraveyard = game && game.graveyard.length > 0 ? game.graveyard[game.graveyard.length - 1] : null;

  return (
    <div className="ar ar-table">
      <div className="ar-top">
        <div className="ar-top-row">
          <Link to="/arena" className="ar-link">
            ← Arena
          </Link>
          {game && (
            <span className="ar-top-links">
              <Link to={`/decks/${deck.id}`} className="ar-link">
                Back to the deck
              </Link>
              <button type="button" className="ar-linkbtn" onClick={restart}>
                Restart
              </button>
            </span>
          )}
        </div>
        <h1 className="ar-title">{title}</h1>
      </div>

      <div className="ar-mat">
        {game && (
          <div className="ar-turnbar">
            <div className="ar-turn">
              <span className="ar-turn-n">Turn {game.turn}</span>
              <span className="ar-turn-sub">{game.onThePlay ? "On the play" : "On the draw"}</span>
            </div>
            <div className={`ar-stat${overLandDrop(game) ? " is-over" : ""}`}>
              <span className="ar-stat-label">Land drop</span>
              <strong>
                {game.landDrops} of {LAND_DROPS}
              </strong>
            </div>
            <div className="ar-stat">
              <span className="ar-stat-label">Lands</span>
              <span className="ar-stat-value">
                <strong>{fieldLands.length}</strong>
                {colors.length > 0 && (
                  <span title="The mana your permanents make">
                    <ManaPips colors={colors} size={18} />
                  </span>
                )}
              </span>
            </div>
            <div className="ar-last-row">
              <p className="ar-last" role="status" aria-live="polite">
                {note}
              </p>
              {past.length > 0 && (
                <button type="button" className="ar-linkbtn ar-undo-inline" onClick={undo} title="Take back the last move (Cmd+Z or Ctrl+Z)">
                  Undo
                </button>
              )}
            </div>
          </div>
        )}

        <div className={`ar-board${game ? " is-play" : ""}`}>
          <div className="ar-zones">
            <div className="ar-zone">
              <span className="ar-zone-label">Command zone</span>
              {deck.commander && game?.command.length === 0 ? (
                <div className="ar-slot ar-empty">Empty</div>
              ) : deck.commander ? (
                <div className="ar-turnable" {...split(cardEvents(deck.commander, "side", (el) => openZoom("command", 0, el))).box}>
                  <button
                    type="button"
                    className="ar-slot ar-pile"
                    aria-label={`Commander: ${deck.commander}. Look closer.`}
                    onClick={(e) => openZoom("command", 0, e.currentTarget)}
                    {...split(cardEvents(deck.commander, "side", (el) => openZoom("command", 0, el))).card}
                  >
                    {picture(deck.commander)}
                  </button>
                  {flipButton(deck.commander)}
                </div>
              ) : (
                <div className="ar-slot ar-empty">No commander</div>
              )}
              {game && deck.commander && <span className="ar-zone-note">Tax +{commanderTax(game)}</span>}
              {game && game.command.length > 0 && (
                <button type="button" className="ar-linkbtn ar-zone-action" aria-label={`Cast ${sideName(game.command[0], turned.includes(game.command[0]) && isModal(game.command[0]))}`} onClick={castNow}>
                  Cast
                </button>
              )}
            </div>
            <div className="ar-zone">
              <span className="ar-zone-label">Library</span>
              {game ? (
                <button
                  type="button"
                  className="ar-slot ar-library"
                  aria-label={`Library, ${cards(library)}. Search it.`}
                  disabled={library === 0}
                  onClick={(e) => openSearch(e.currentTarget)}
                >
                  <span className="ar-library-count">{library}</span>
                  {library > 0 && <span className="ar-library-hint">Search</span>}
                </button>
              ) : (
                <div className="ar-slot ar-library" aria-hidden="true">
                  <span className="ar-library-count">{library}</span>
                </div>
              )}
              <span className="ar-zone-note">{cards(library)}</span>
              {game && library > 1 && (
                <button type="button" className="ar-linkbtn ar-zone-action" aria-label="Shuffle your library" onClick={shuffleNow}>
                  Shuffle
                </button>
              )}
            </div>
            {game && (
              <div className="ar-zone">
                <span className="ar-zone-label">Graveyard</span>
                {topOfGraveyard ? (
                  <div className="ar-turnable" {...split(cardEvents(topOfGraveyard, "side", (el) => openZoom("graveyard", 0, el))).box}>
                    <button
                      type="button"
                      className="ar-slot ar-pile"
                      aria-label={`Graveyard, ${cards(game.graveyard.length)}. Look through it.`}
                      onClick={(e) => openZoom("graveyard", 0, e.currentTarget)}
                      {...split(cardEvents(topOfGraveyard, "side", (el) => openZoom("graveyard", 0, el))).card}
                    >
                      {picture(topOfGraveyard)}
                    </button>
                    {flipButton(topOfGraveyard)}
                  </div>
                ) : (
                  <div className="ar-slot ar-empty">Empty</div>
                )}
                <span className="ar-zone-note">{cards(game.graveyard.length)}</span>
              </div>
            )}
          </div>

          {game ? (
            <div className="ar-field">
              <FieldRow
                label="Lands"
                places={fieldLands}
                battlefield={game.battlefield}
                offset={0}
                empty="No lands yet."
                tapped={game.tapped}
                picture={picture}
                flipButton={flipButton}
                onTap={tap}
                onOpen={(pos, from) => openZoom("battlefield", pos, from)}
                events={(name, pos) => cardEvents(name, "side", (el) => openZoom("battlefield", pos, el), true)}
              />
              <FieldRow
                label="Other permanents"
                places={fieldOthers}
                battlefield={game.battlefield}
                offset={fieldLands.length}
                empty="Nothing else yet."
                tapped={game.tapped}
                picture={picture}
                flipButton={flipButton}
                onTap={tap}
                onOpen={(pos, from) => openZoom("battlefield", pos, from)}
                events={(name, pos) => cardEvents(name, "side", (el) => openZoom("battlefield", pos, el), true)}
              />
            </div>
          ) : (
            <div className="ar-status" role="status" aria-live="polite">
              {phase === "loading" || !opening ? (
                <strong>Shuffling…</strong>
              ) : (
                <>
                  <strong>
                    {phase === "bottoming" && `Choose ${cards(need)} for the bottom`}
                    {phase === "deciding" && (opening.mulligans === 0 ? "Opening hand" : opening.mulligans === 1 ? "Mulligan 1 (free)" : `Mulligan ${opening.mulligans}`)}
                  </strong>
                  <span>
                    {phase === "deciding" && opening.mulligans === 0 && "Keep these seven, or mulligan for a new seven. Your first mulligan is free."}
                    {phase === "deciding" && opening.mulligans === 1 && "The first mulligan is free, so a hand you keep now is still seven cards."}
                    {phase === "deciding" && opening.mulligans >= 2 && `Keeping this hand puts ${cards(need)} on the bottom of your library, so you would play with ${keepSize(opening.mulligans)}.`}
                    {phase === "bottoming" && bottom && `${bottom.length} of ${need} chosen. Tap a card to choose it, or tap it again to take it back.`}
                  </span>
                  <div className="ar-order">
                    <div className="ar-order-pick" role="group" aria-label="Turn order">
                      <button type="button" aria-pressed={!onThePlay} onClick={() => setOnThePlay(false)}>
                        On the draw
                      </button>
                      <button type="button" aria-pressed={onThePlay} onClick={() => setOnThePlay(true)}>
                        On the play
                      </button>
                    </div>
                    <small>{onThePlay ? "You skip the draw on turn 1." : "You draw a card on turn 1."}</small>
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        <section className="ar-hand-area" aria-label="Your hand">
          {opening && (
            <ul className={`ar-hand${game ? " is-play" : ""}`} key={deals}>
              {handNames.map((name, i) => {
                const chosen = bottom?.includes(i) ?? false;
                const verb = handKind(name) === "spell" ? "Cast" : "Play";
                const events = split(cardEvents(name, "above", (el) => openZoom(game ? "hand" : "opening", i, el), true));
                return (
                  <li key={i} style={{ "--i": game ? 0 : i } as CSSProperties} {...events.box}>
                    <button
                      type="button"
                      className={`ar-card${chosen ? " is-bottom" : ""}`}
                      aria-pressed={bottom ? chosen : undefined}
                      aria-label={game ? `${verb} ${sideName(name, turned.includes(name) && isModal(name))}` : bottom ? `${name}, ${chosen ? "chosen for" : "put on"} the bottom` : `${name}, look closer`}
                      onClick={(e) => (game ? playCard(i) : bottom ? toggleBottom(i) : openZoom("opening", i, e.currentTarget))}
                      {...events.card}
                    >
                      {picture(name)}
                      {chosen && <span className="ar-bottom-tag">Bottom</span>}
                    </button>
                    {flipButton(name)}
                  </li>
                );
              })}
            </ul>
          )}
          {game && game.hand.length === 0 && <p className="ar-muted ar-empty-hand">Your hand is empty.</p>}
        </section>
      </div>

      <div className={`ar-actions${game ? " is-play" : ""}`}>
        {phase === "deciding" && opening && (
          <>
            <button type="button" className="ar-btn ar-primary" onClick={keepHand}>
              Keep this hand
            </button>
            <button type="button" className="ar-btn" onClick={takeMulligan} disabled={!canMulligan(opening)} title={canMulligan(opening) ? undefined : "There is no smaller hand to mulligan to."}>
              Mulligan
              <small>{keepSize(opening.mulligans + 1) === HAND_SIZE ? "free" : canMulligan(opening) ? `to ${keepSize(opening.mulligans + 1)}` : ""}</small>
            </button>
          </>
        )}
        {phase === "bottoming" && bottom && (
          <>
            <button type="button" className="ar-btn ar-primary" onClick={confirmBottom} disabled={bottom.length !== need}>
              Put {cards(need)} on the bottom
            </button>
            <button type="button" className="ar-btn" onClick={() => setBottom(null)}>
              Back
            </button>
          </>
        )}
        {game && (
          <>
            <button type="button" className="ar-btn ar-primary" onClick={takeNextTurn}>
              Next turn
            </button>
            <button type="button" className="ar-btn" onClick={drawCard} disabled={!canDraw(game)} title={canDraw(game) ? undefined : "The library is empty."}>
              Draw
            </button>
            <button type="button" className="ar-btn ar-search-btn" onClick={(e) => openSearch(e.currentTarget)} disabled={!canDraw(game)} title={canDraw(game) ? "Search your library for a card" : "The library is empty."}>
              Search<span className="ar-search-btn-more"> library</span>
            </button>
            <button type="button" className="ar-btn ar-look-btn" onClick={(e) => openLook(e.currentTarget)} disabled={!canDraw(game)} title={canDraw(game) ? "Look at the top cards of your library" : "The library is empty."}>
              <span className="ar-btn-long">Look at top</span>
              <span className="ar-btn-short">Top</span>
            </button>
            <button type="button" className="ar-btn" onClick={undo} disabled={past.length === 0}>
              Undo
            </button>
          </>
        )}
      </div>

      {game && search && (
        <LibrarySearch
          size={game.library.length}
          entries={searchList}
          types={typeCounts(searchAll, typeLineOf)}
          search={search}
          infoOf={(name) => info?.[name]}
          thumb={thumb}
          picture={picture}
          onQuery={(query) => setSearch({ ...search, query })}
          onType={(type) => setSearch({ ...search, type })}
          onTake={takeCard}
          onTop={takeCardToTop}
          onLook={(pos, from) => openZoom("library", pos, from)}
          onUndo={undoTake}
          onClose={closeSearch}
        />
      )}

      {game && look && (
        <TopLook
          size={game.library.length}
          rows={look}
          nameOf={(index) => game.library[index]}
          infoOf={(name) => info?.[name]}
          thumb={thumb}
          picture={picture}
          untouched={isUntouched(look)}
          onCount={lookAt}
          onPlace={setLookPlace}
          onMove={moveLookRow}
          onLook={(pos, from) => openZoom("look", pos, from)}
          onDone={() => closeLook(true)}
          onCancel={() => closeLook(false)}
        />
      )}

      {hover && !zoom && !search && !look && <Preview box={hover.box} prefer={hover.prefer}>{picture(hover.name)}</Preview>}

      {zoom && zoomEntry && (
        <Zoom
          name={zoomEntry.name}
          picture={picture(zoomEntry.name)}
          flip={info?.[zoomEntry.name]?.hasBack ? { face: faceOf(zoomEntry.name), run: () => turnOver(zoomEntry.name) } : undefined}
          zone={ZONE_LABEL[zoom.zone]}
          position={zoom.pos}
          count={zoomCount}
          actions={actionsFor(zoom.zone, zoomEntry)}
          onPrev={() => setZoom((z) => (z ? { ...z, pos: Math.max(z.pos - 1, 0) } : z))}
          onNext={() => setZoom((z) => (z ? { ...z, pos: Math.min(z.pos + 1, zoomCount - 1) } : z))}
          onClose={closeZoom}
        />
      )}
    </div>
  );
}

// A card's art; until its Scryfall id is known, a frame with its name.
function Face({ name, src, lazy = false }: { name: string; src: string | null; lazy?: boolean }) {
  return src ? <img src={src} alt="" draggable={false} loading={lazy ? "lazy" : undefined} /> : <span className="ar-missing">{name}</span>;
}

// The large preview of the card the mouse rests on. It takes no pointer, so it never gets between the mouse and the
// cards.
function Preview({ box, prefer, children }: { box: Box; prefer: Prefer; children: ReactNode }) {
  const view = { width: document.documentElement.clientWidth, height: window.innerHeight };
  const size = previewSize(view);
  const spot = placePreview(box, size, view, prefer);
  return (
    <div className="ar-preview" style={{ left: spot.left, top: spot.top, width: size.width }} aria-hidden="true">
      {children}
    </div>
  );
}

// One row of the battlefield, as small cards. `places` are the cards' places in the battlefield list, and `offset` is
// where the row starts among all the cards of the battlefield as the large view walks them.
// A row of the battlefield. A click taps or untaps a card; Shift+Enter looks closer, for a keyboard with no menu key.
// `onTap` takes the card's place on the battlefield, and `onOpen` its place in the order shown.
function FieldRow({ label, places, battlefield, offset, empty, tapped, picture, flipButton, onTap, onOpen, events }: { label: string; places: number[]; battlefield: string[]; offset: number; empty: string; tapped: number[]; picture: (name: string) => ReactNode; flipButton: (name: string) => ReactNode; onTap: (place: number) => void; onOpen: (pos: number, from: HTMLElement) => void; events: (name: string, pos: number) => HTMLAttributes<HTMLElement> }) {
  return (
    <div className="ar-row">
      <span className="ar-zone-label">
        {label} <span className="ar-row-n">{places.length}</span>
      </span>
      {places.length === 0 ? (
        <p className="ar-row-empty">{empty}</p>
      ) : (
        <ul className="ar-row-cards">
          {places.map((place, i) => {
            const name = battlefield[place];
            const { onPointerEnter, onPointerLeave, ...card } = events(name, offset + i);
            const isTapped = tapped.includes(place);
            // A key that stays with the card when one before it leaves, so that only a card tapped or untapped turns.
            const key = `${name}#${battlefield.slice(0, place).filter((other) => other === name).length}`;
            return (
              <li key={key} className={isTapped ? "is-tapped" : undefined} onPointerEnter={onPointerEnter} onPointerLeave={onPointerLeave}>
                <button
                  type="button"
                  className="ar-fcard"
                  aria-label={`Tap ${name}`}
                  aria-pressed={isTapped}
                  onClick={() => onTap(place)}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter" || !e.shiftKey) return;
                    e.preventDefault();
                    onOpen(offset + i, e.currentTarget);
                  }}
                  {...card}
                >
                  {picture(name)}
                </button>
                {flipButton(name)}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

// The library search: a filter, the library by name with a button for each place a card can be taken to, and, on a wide
// screen, the card the pointer rests on, large. It stays open while cards are taken.
function LibrarySearch({ size, entries, types, search, infoOf, thumb, picture, onQuery, onType, onTake, onTop, onLook, onUndo, onClose }: {
  size: number;
  entries: LibraryEntry[];
  types: { type: string; cards: number }[];
  search: SearchState;
  infoOf: (name: string) => CardInfo | undefined;
  thumb: (name: string) => ReactNode;
  picture: (name: string) => ReactNode;
  onQuery: (query: string) => void;
  onType: (type: string | null) => void;
  onTake: (index: number, to: Fetched) => void;
  onTop: (index: number) => void;
  onLook: (pos: number, from: HTMLElement) => void;
  onUndo: () => void;
  onClose: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [shown, setShown] = useState<string | null>(null);
  useEffect(() => {
    // A keyboard gets the filter, ready to type in; a phone doesn't get its keyboard over the list.
    if (window.matchMedia("(pointer: fine)").matches) input.current?.focus({ preventScroll: true });
    else panel.current?.focus({ preventScroll: true });
  }, []);
  // A card taken takes its row away, and the focus with it: it goes to the panel, so the keys still work.
  const taken = search.took.length;
  useEffect(() => {
    const p = panel.current;
    if (p && !p.contains(document.activeElement)) p.focus({ preventScroll: true });
  }, [taken]);
  const current = entries.find((e) => e.name === shown) ?? entries[0];
  const copies = entries.reduce((n, e) => n + e.count, 0);
  const filtered = search.query.trim() !== "" || search.type !== null;
  return (
    <div className="ar-search" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={panel} className="ar-search-panel" role="dialog" aria-modal="true" aria-label="Search your library" tabIndex={-1}>
        <div className="ar-search-head">
          <h2>
            Search your library <small>{cards(size)}</small>
          </h2>
          <button type="button" className="ar-search-close" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </div>

        <div className="ar-search-main">
          <input
            ref={input}
            type="text"
            className="ar-search-input"
            value={search.query}
            onChange={(e) => onQuery(e.target.value)}
            placeholder="Filter by name or type"
            aria-label="Filter the library by name or type"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
          />
          <div className="ar-search-chips" role="group" aria-label="Card type">
            <button type="button" className="ar-chip" aria-pressed={search.type === null} onClick={() => onType(null)}>
              All
            </button>
            {types.map((t) => (
              <button key={t.type} type="button" className="ar-chip" aria-pressed={search.type === t.type} onClick={() => onType(search.type === t.type ? null : t.type)}>
                {t.type} <small>{t.cards}</small>
              </button>
            ))}
          </div>
          <p className="ar-search-count" role="status">
            {size === 0 ? "Your library is empty." : entries.length === 0 ? "Nothing in your library matches." : filtered ? `${cards(copies)} match.` : "Every card in your library, by name."}
          </p>
          <ul className="ar-search-list">
            {entries.map((e, pos) => {
              const info = infoOf(e.name);
              return (
                <li key={e.name} className="ar-search-row" onPointerEnter={(ev) => ev.pointerType === "mouse" && setShown(e.name)} onFocus={() => setShown(e.name)}>
                  <button type="button" className="ar-search-thumb" aria-label={`${e.name}, look closer`} onClick={(ev) => onLook(pos, ev.currentTarget)}>
                    {thumb(e.name)}
                  </button>
                  <div className="ar-search-info">
                    <span className="ar-search-name">
                      {e.name}
                      {e.count > 1 && <small> ×{e.count}</small>}
                    </span>
                    <ManaCost cost={info?.manaCost} />
                    <span className="ar-search-type">{info?.typeLine ?? ""}</span>
                  </div>
                  <div className="ar-search-acts">
                    <button type="button" className="ar-btn ar-primary" aria-label={`Take ${e.name} to your hand`} onClick={() => onTake(e.index, "hand")}>
                      Hand
                    </button>
                    <button type="button" className="ar-btn" aria-label={`Take ${e.name} onto the battlefield`} onClick={() => onTake(e.index, "battlefield")}>
                      Battlefield
                    </button>
                    <button type="button" className="ar-btn" aria-label={`Take ${e.name} to your graveyard`} onClick={() => onTake(e.index, "graveyard")}>
                      Graveyard
                    </button>
                    <button
                      type="button"
                      className="ar-btn"
                      aria-label={`Shuffle your library and put ${e.name} on top`}
                      title="Shuffle your library, then put this card on top. This ends the search."
                      onClick={() => onTop(e.index)}
                    >
                      Top
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="ar-search-view" aria-hidden="true">
          {current && (
            <div className="ar-search-art">
              {picture(current.name)}
            </div>
          )}
        </div>

        <div className="ar-search-foot">
          <p className={`ar-search-took${search.took.length === 0 ? " is-idle" : ""}`} role="status" aria-live="polite">
            {search.took.length > 0 ? `Taken: ${tookText(search.took)}.` : "Take as many cards as you like, then close, which shuffles your library. Top shuffles first and ends the search."}
          </p>
          <div className="ar-search-foot-btns">
            <button type="button" className="ar-btn" onClick={onUndo} disabled={search.took.length === 0}>
              Undo take
            </button>
            <button type="button" className="ar-btn ar-primary" onClick={onClose}>
              {search.took.length > 0 ? "Done, shuffle" : "Close"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// A look at the top of the library: a row for each card, top first, with the buttons to send it somewhere and to move it
// up or down the list, and, on a wide screen, the card the pointer rests on, large. Nothing moves until Done.
function TopLook({ size, rows, nameOf, infoOf, thumb, picture, untouched, onCount, onPlace, onMove, onLook, onDone, onCancel }: {
  size: number;
  rows: LookRow[];
  nameOf: (index: number) => string;
  infoOf: (name: string) => CardInfo | undefined;
  thumb: (name: string) => ReactNode;
  picture: (name: string) => ReactNode;
  untouched: boolean;
  onCount: (count: number) => void;
  onPlace: (pos: number, to: Place) => void;
  onMove: (pos: number, by: -1 | 1) => void;
  onLook: (pos: number, from: HTMLElement) => void;
  onDone: () => void;
  onCancel: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [shown, setShown] = useState<number | null>(null);
  const n = rows.length;
  // What is typed in the count while it isn't a number to look at yet, such as an empty box. Otherwise the box shows n.
  const [draft, setDraft] = useState<string | null>(null);
  const step = (by: number) => {
    setDraft(null);
    onCount(n + by);
  };
  useEffect(() => {
    // The panel, not the count: a phone doesn't get its keyboard over the list.
    panel.current?.focus({ preventScroll: true });
  }, []);
  // A row that moves is moved in the page, and the browser may drop the focus from its button: it goes back to the same
  // button, or, if the row can't go further, to the other one.
  const moved = useRef<{ index: number; by: -1 | 1 } | null>(null);
  useEffect(() => {
    const m = moved.current;
    if (!m) return;
    moved.current = null;
    const button = (by: -1 | 1) => list.current?.querySelector<HTMLButtonElement>(`[data-move="${m.index}:${by}"]`);
    const same = button(m.by);
    (same && !same.disabled ? same : button(m.by === 1 ? -1 : 1))?.focus({ preventScroll: true });
  }, [rows]);
  const current = rows.find((r) => r.index === shown) ?? rows[0];
  return (
    <div className="ar-search ar-look" onMouseDown={(e) => e.target === e.currentTarget && untouched && onCancel()}>
      <div ref={panel} className="ar-search-panel" role="dialog" aria-modal="true" aria-label="Look at the top of your library" tabIndex={-1}>
        <div className="ar-search-head">
          <h2>
            Top of your library <small>{cards(size)}</small>
          </h2>
          <button type="button" className="ar-search-close" aria-label="Cancel" onClick={onCancel}>
            ×
          </button>
        </div>

        <div className="ar-search-main">
          <div className="ar-look-count">
            <label htmlFor="ar-look-n">Look at the top</label>
            <div className="ar-look-step">
              <button type="button" className="ar-btn" aria-label="Look at one card fewer" disabled={n <= 1} onClick={() => step(-1)}>
                −
              </button>
              <input
                id="ar-look-n"
                type="number"
                inputMode="numeric"
                min={1}
                max={size}
                value={draft ?? String(n)}
                onChange={(e) => {
                  const typed = Number.parseInt(e.target.value, 10);
                  if (Number.isInteger(typed) && typed >= 1) {
                    setDraft(null);
                    onCount(typed);
                  } else {
                    setDraft(e.target.value);
                  }
                }}
                onBlur={() => setDraft(null)}
              />
              <button type="button" className="ar-btn" aria-label="Look at one card more" disabled={n >= size} onClick={() => step(1)}>
                +
              </button>
            </div>
            <span>{n === 1 ? "card" : "cards"}</span>
          </div>
          <p className="ar-search-count">The top card is first. Cards you put back keep this order, the first nearest the top.</p>
          <ul ref={list} className="ar-search-list">
            {rows.map((row, pos) => {
              const name = nameOf(row.index);
              const info = infoOf(name);
              return (
                <li key={row.index} className={`ar-look-row${row.to === "top" ? "" : " is-sent"}`} onPointerEnter={(ev) => ev.pointerType === "mouse" && setShown(row.index)} onFocus={() => setShown(row.index)}>
                  <button type="button" className="ar-search-thumb" aria-label={`${name}, look closer`} onClick={(ev) => onLook(pos, ev.currentTarget)}>
                    {thumb(name)}
                  </button>
                  <div className="ar-search-info">
                    <span className="ar-search-name">
                      <span className="ar-look-pos" aria-hidden="true">
                        {pos + 1}
                      </span>
                      {name}
                    </span>
                    <ManaCost cost={info?.manaCost} />
                    <span className="ar-search-type">{info?.typeLine ?? ""}</span>
                  </div>
                  <div className="ar-look-move">
                    <button
                      type="button"
                      className="ar-btn"
                      aria-label={`Move ${name} up`}
                      data-move={`${row.index}:-1`}
                      disabled={pos === 0}
                      onClick={() => {
                        moved.current = { index: row.index, by: -1 };
                        onMove(pos, -1);
                      }}
                    >
                      ▲
                    </button>
                    <button
                      type="button"
                      className="ar-btn"
                      aria-label={`Move ${name} down`}
                      data-move={`${row.index}:1`}
                      disabled={pos === n - 1}
                      onClick={() => {
                        moved.current = { index: row.index, by: 1 };
                        onMove(pos, 1);
                      }}
                    >
                      ▼
                    </button>
                  </div>
                  <div className="ar-look-dest" role="group" aria-label={`Where ${name} goes`}>
                    {PLACES.map((to) => (
                      <button key={to} type="button" className="ar-chip" aria-pressed={row.to === to} onClick={() => onPlace(pos, to)}>
                        {PLACE_LABEL[to]}
                      </button>
                    ))}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="ar-search-view" aria-hidden="true">
          {current && (
            <div className="ar-search-art">
              {picture(nameOf(current.index))}
            </div>
          )}
        </div>

        <div className="ar-search-foot">
          <p className={`ar-search-took${untouched ? " is-idle" : ""}`} role="status" aria-live="polite">
            {untouched ? "Choose where each card goes. Nothing moves until you press Done." : `${summarize(rows)}.`}
          </p>
          <div className="ar-search-foot-btns">
            <button type="button" className="ar-btn" onClick={onCancel}>
              Cancel
            </button>
            <button type="button" className="ar-btn ar-primary" onClick={onDone}>
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// One card, large, with the buttons to move to the one before and the one after it, and what can be done with it.
function Zoom({ name, picture, flip, zone, position, count, actions, onPrev, onNext, onClose }: { name: string; picture: ReactNode; flip?: { face: CardFace; run: () => void }; zone: string; position: number; count: number; actions?: ZoomAction[]; onPrev: () => void; onNext: () => void; onClose: () => void }) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    close.current?.focus({ preventScroll: true });
  }, []);
  // A finger held on a card opens this view, and lifts over it a moment later: that must not press anything here.
  const opened = useRef(0);
  useEffect(() => {
    opened.current = now();
  }, []);
  const settled = () => now() - opened.current > SETTLE_MS;
  const guard = (f: () => void) => () => {
    if (settled()) f();
  };
  return (
    <div className="ar-zoom" onMouseDown={(e) => e.target === e.currentTarget && settled() && onClose()}>
      <div className="ar-zoom-panel" role="dialog" aria-modal="true" aria-label={name}>
        <button ref={close} type="button" className="ar-zoom-close" aria-label="Close" onClick={guard(onClose)}>
          ×
        </button>
        <div className="ar-zoom-art">{picture}</div>
        <div className="ar-zoom-bar">
          <button type="button" className="ar-btn" onClick={guard(onPrev)} disabled={position === 0} aria-label="Previous card">
            ‹
          </button>
          <span>
            {name}{" "}
            <small>
              {zone} · {position + 1} of {count}
            </small>
          </span>
          <button type="button" className="ar-btn" onClick={guard(onNext)} disabled={position === count - 1} aria-label="Next card">
            ›
          </button>
        </div>
        {(actions || flip) && (
          <div className="ar-zoom-actions">
            {flip && <FlipButton name={name} className="ar-btn ar-flip-btn" label="Flip card" face={flip.face} onFlip={guard(flip.run)} />}
            {actions?.map((a) => (
              <button key={a.label} type="button" className={`ar-btn${a.primary ? " ar-primary" : ""}`} onClick={guard(a.run)}>
                {a.label}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
