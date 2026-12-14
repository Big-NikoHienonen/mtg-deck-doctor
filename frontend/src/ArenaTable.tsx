import { useEffect, useRef, useState, type CSSProperties, type HTMLAttributes } from "react";
import { Link, useParams } from "react-router-dom";
import { getCardInfoBatch, getDeck, UNREACHABLE, type CardInfo, type Deck } from "./api";
import { LAND_DROPS, battlefieldOf, canDraw, cardKind, colorsOnBattlefield, draw, moveCard, nextTurn, overLandDrop, play, startGame, type Game, type Zone } from "./game";
import ManaPips from "./ManaPips";
import { HAND_SIZE, bottomCount, canMulligan, deal, keep, keepSize, mulligan, secureRandom, type Opening } from "./opening";
import { placePreview, previewSize, type Box, type Prefer } from "./preview";
import { cardImageUrl } from "./printings";
import "./arena.css";

const cards = (n: number) => `${n} ${n === 1 ? "card" : "cards"}`;
const now = () => performance.now();

// A card looked at closely: the zone it is in and its place in that zone's list as the page shows it. The opening
// hand, before the game, is a zone of its own, and so is the command zone.
type ZoomState = { zone: Zone | "opening" | "command"; pos: number };
// A card of a zone: its name, and its place in the zone's list in the game.
type Entry = { name: string; index: number };
type ZoomAction = { label: string; primary?: boolean; run: () => void };
// The game as it was before a move, for undo.
type Snapshot = { game: Game; note: string };

const ZONE_LABEL: Record<ZoomState["zone"], string> = { opening: "Hand", hand: "Hand", battlefield: "Battlefield", graveyard: "Graveyard", command: "Command zone" };

// How long the pointer rests on a card before its preview shows, so that sweeping across the hand doesn't flicker.
const HOVER_DELAY = 120;
// How long a finger is held on a card to look at it, and how far it may move meanwhile.
const HOLD_MS = 450;
const HOLD_SLOP = 10;
// The large view ignores taps for this long after it opens, so the finger that opened it can't press a button in it.
const SETTLE_MS = 350;

// The table: a deck's opening hand, and then a game played alone. The deck's 99 cards are shuffled and seven are
// drawn; you keep the hand or mulligan, as often as you like (opening.ts). Once you keep, the game starts at turn 1,
// and you draw, play cards and move them to the graveyard by hand (game.ts). The commander waits in the command zone.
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
  const [zoom, setZoom] = useState<ZoomState | null>(null);
  const opener = useRef<HTMLElement | null>(null);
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
    setZoom(null);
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

  const kindOf = (name: string) => cardKind(info?.[name]?.typeLine);
  // The battlefield is shown as the lands, then everything else. `fieldOrder` is that order, as places in the list.
  const fieldLands = game ? battlefieldOf(game, "land", kindOf) : [];
  const landPlaces = new Set(fieldLands);
  const fieldOthers = game ? game.battlefield.map((_, i) => i).filter((i) => !landPlaces.has(i)) : [];
  const fieldOrder = [...fieldLands, ...fieldOthers];

  // The cards of a zone in the order they are shown, which is the order the arrows of the large view walk.
  function entriesOf(zone: ZoomState["zone"]): Entry[] {
    if (zone === "opening") return (opening?.hand ?? []).map((name, index) => ({ name, index }));
    if (zone === "command") return deck && deck.commander ? [{ name: deck.commander, index: 0 }] : [];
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
  // are `holdable`: a click plays them, so a finger held on one opens it instead.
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
    setZoom(null);
  }

  function takeMulligan() {
    if (!opening) return;
    setOpening(mulligan(opening, secureRandom));
    setDeals((n) => n + 1);
    setBottom(null);
  }

  // The kept hand becomes a game, which begins at turn 1.
  function begin(kept: Opening) {
    const started = startGame(kept, onThePlay);
    const drew = started.hand.length > kept.hand.length;
    setOpening(kept);
    setGame(started);
    setPast([]);
    setBottom(null);
    setZoom(null);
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
    setPast((p) => [...p, { game, note }]);
    setGame(next);
    setNote(message);
    setZoom(null);
  }

  function undo() {
    const last = past[past.length - 1];
    if (!last) return;
    setGame(last.game);
    setNote(last.note);
    setPast(past.slice(0, -1));
    setZoom(null);
  }

  // Cmd+Z or Ctrl+Z takes back the last move, unless the large view is open.
  const undoRef = useRef(undo);
  useEffect(() => {
    undoRef.current = undo;
  });
  const playing = game !== null;
  useEffect(() => {
    if (!playing) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "z" && !document.querySelector(".ar-zoom")) {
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
    const name = game.hand[index];
    const kind = kindOf(name);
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

  // What can be done with the card looked at closely.
  function actionsFor(zone: ZoomState["zone"], entry: Entry): ZoomAction[] | undefined {
    if (!game || zone === "opening" || zone === "command") return undefined;
    const { name, index } = entry;
    if (zone === "hand") {
      const kind = kindOf(name);
      const actions: ZoomAction[] = [{ label: kind === "land" ? "Play land" : kind === "spell" ? "Cast" : "Play", primary: true, run: () => playCard(index) }];
      if (kind !== "permanent") actions.push({ label: kind === "land" ? "Onto battlefield, no land drop" : "Onto battlefield", run: () => moveTo("hand", index, "battlefield", `${name} is on the battlefield.`) });
      actions.push({ label: "Discard", run: () => moveTo("hand", index, "graveyard", `Discarded ${name}.`) });
      return actions;
    }
    if (zone === "battlefield") {
      return [
        { label: "Back to hand", run: () => moveTo("battlefield", index, "hand", `${name} went back to your hand.`) },
        { label: "To graveyard", run: () => moveTo("battlefield", index, "graveyard", `${name} went to the graveyard.`) },
      ];
    }
    return [
      { label: "Back to hand", run: () => moveTo("graveyard", index, "hand", `${name} returned to your hand.`) },
      { label: "Onto battlefield", run: () => moveTo("graveyard", index, "battlefield", `${name} returned to the battlefield.`) },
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
  const imageOf = (name: string) => cardImageUrl(info?.[name]?.id, deck.printings[name], "normal");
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
              {deck.commander ? (
                <button
                  type="button"
                  className="ar-slot ar-pile"
                  aria-label={`Commander: ${deck.commander}. Look closer.`}
                  onClick={(e) => openZoom("command", 0, e.currentTarget)}
                  {...cardEvents(deck.commander, "side", (el) => openZoom("command", 0, el))}
                >
                  <Face name={deck.commander} src={imageOf(deck.commander)} />
                </button>
              ) : (
                <div className="ar-slot ar-empty">No commander</div>
              )}
            </div>
            <div className="ar-zone">
              <span className="ar-zone-label">Library</span>
              <div className="ar-slot ar-library" aria-hidden="true">
                <span className="ar-library-count">{library}</span>
              </div>
              <span className="ar-zone-note">{cards(library)}</span>
            </div>
            {game && (
              <div className="ar-zone">
                <span className="ar-zone-label">Graveyard</span>
                {topOfGraveyard ? (
                  <button
                    type="button"
                    className="ar-slot ar-pile"
                    aria-label={`Graveyard, ${cards(game.graveyard.length)}. Look through it.`}
                    onClick={(e) => openZoom("graveyard", 0, e.currentTarget)}
                    {...cardEvents(topOfGraveyard, "side", (el) => openZoom("graveyard", 0, el))}
                  >
                    <Face name={topOfGraveyard} src={imageOf(topOfGraveyard)} />
                  </button>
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
                imageOf={imageOf}
                onOpen={(pos, from) => openZoom("battlefield", pos, from)}
                events={(name, pos) => cardEvents(name, "side", (el) => openZoom("battlefield", pos, el))}
              />
              <FieldRow
                label="Other permanents"
                places={fieldOthers}
                battlefield={game.battlefield}
                offset={fieldLands.length}
                empty="Nothing else yet."
                imageOf={imageOf}
                onOpen={(pos, from) => openZoom("battlefield", pos, from)}
                events={(name, pos) => cardEvents(name, "side", (el) => openZoom("battlefield", pos, el))}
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
                const verb = kindOf(name) === "spell" ? "Cast" : "Play";
                return (
                  <li key={i} style={{ "--i": game ? 0 : i } as CSSProperties}>
                    <button
                      type="button"
                      className={`ar-card${chosen ? " is-bottom" : ""}`}
                      aria-pressed={bottom ? chosen : undefined}
                      aria-label={game ? `${verb} ${name}` : bottom ? `${name}, ${chosen ? "chosen for" : "put on"} the bottom` : `${name}, look closer`}
                      onClick={(e) => (game ? playCard(i) : bottom ? toggleBottom(i) : openZoom("opening", i, e.currentTarget))}
                      {...cardEvents(name, "above", (el) => openZoom(game ? "hand" : "opening", i, el), true)}
                    >
                      <Face name={name} src={imageOf(name)} />
                      {chosen && <span className="ar-bottom-tag">Bottom</span>}
                    </button>
                    {(bottom || game) && (
                      <button type="button" className="ar-look" aria-label={`Look closer at ${name}`} onClick={(e) => openZoom(game ? "hand" : "opening", i, e.currentTarget)}>
                        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
                          <path d="M5.5 1a4.5 4.5 0 1 0 2.6 8.2l3.4 3.4 1-1-3.4-3.4A4.5 4.5 0 0 0 5.5 1Zm0 1.4a3.1 3.1 0 1 1 0 6.2 3.1 3.1 0 0 1 0-6.2Z" fill="currentColor" />
                        </svg>
                      </button>
                    )}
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
            <button type="button" className="ar-btn" onClick={undo} disabled={past.length === 0}>
              Undo
            </button>
          </>
        )}
      </div>

      {hover && !zoom && <Preview name={hover.name} src={imageOf(hover.name)} box={hover.box} prefer={hover.prefer} />}

      {zoom && zoomEntry && (
        <Zoom
          name={zoomEntry.name}
          src={imageOf(zoomEntry.name)}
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
function Face({ name, src }: { name: string; src: string | null }) {
  return src ? <img src={src} alt="" draggable={false} /> : <span className="ar-missing">{name}</span>;
}

// The large preview of the card the mouse rests on. It takes no pointer, so it never gets between the mouse and the
// cards.
function Preview({ name, src, box, prefer }: { name: string; src: string | null; box: Box; prefer: Prefer }) {
  const view = { width: document.documentElement.clientWidth, height: window.innerHeight };
  const size = previewSize(view);
  const spot = placePreview(box, size, view, prefer);
  return (
    <div className="ar-preview" style={{ left: spot.left, top: spot.top, width: size.width }} aria-hidden="true">
      <Face name={name} src={src} />
    </div>
  );
}

// One row of the battlefield, as small cards. `places` are the cards' places in the battlefield list, and `offset` is
// where the row starts among all the cards of the battlefield as the large view walks them.
function FieldRow({ label, places, battlefield, offset, empty, imageOf, onOpen, events }: { label: string; places: number[]; battlefield: string[]; offset: number; empty: string; imageOf: (name: string) => string | null; onOpen: (pos: number, from: HTMLElement) => void; events: (name: string, pos: number) => HTMLAttributes<HTMLElement> }) {
  return (
    <div className="ar-row">
      <span className="ar-zone-label">
        {label} <span className="ar-row-n">{places.length}</span>
      </span>
      {places.length === 0 ? (
        <p className="ar-row-empty">{empty}</p>
      ) : (
        <ul className="ar-row-cards">
          {places.map((place, i) => (
            <li key={place}>
              <button type="button" className="ar-fcard" aria-label={`${battlefield[place]}, look closer`} onClick={(e) => onOpen(offset + i, e.currentTarget)} {...events(battlefield[place], offset + i)}>
                <Face name={battlefield[place]} src={imageOf(battlefield[place])} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// One card, large, with the buttons to move to the one before and the one after it, and what can be done with it.
function Zoom({ name, src, zone, position, count, actions, onPrev, onNext, onClose }: { name: string; src: string | null; zone: string; position: number; count: number; actions?: ZoomAction[]; onPrev: () => void; onNext: () => void; onClose: () => void }) {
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
        <div className="ar-zoom-art">
          <Face name={name} src={src} />
        </div>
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
        {actions && (
          <div className="ar-zoom-actions">
            {actions.map((a) => (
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
