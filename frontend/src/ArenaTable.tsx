import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Link, useParams } from "react-router-dom";
import { getCardInfoBatch, getDeck, UNREACHABLE, type CardInfo, type Deck } from "./api";
import { HAND_SIZE, bottomCount, canMulligan, deal, keep, keepSize, mulligan, secureRandom, type Opening } from "./opening";
import { cardImageUrl } from "./printings";
import "./arena.css";

const cards = (n: number) => `${n} ${n === 1 ? "card" : "cards"}`;

// The table: a deck's opening hand. The deck's 99 cards are shuffled and seven are drawn; you keep the hand or
// mulligan, as often as you like, and a hand you keep after more than one mulligan puts cards on the bottom of the
// library. The commander waits in the command zone. The rules are in opening.ts.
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
  const [zoom, setZoom] = useState<number | null>(null);
  const opener = useRef<HTMLElement | null>(null);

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

  // While a card is looked at closely: Escape closes, and the arrows move between the cards of the hand.
  useEffect(() => {
    if (zoom === null || !opening) return;
    const last = opening.hand.length - 1;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeZoom();
      else if (e.key === "ArrowRight") setZoom((z) => (z === null ? z : Math.min(z + 1, last)));
      else if (e.key === "ArrowLeft") setZoom((z) => (z === null ? z : Math.max(z - 1, 0)));
    };
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoom === null, opening]);

  function openZoom(index: number, from: HTMLElement) {
    opener.current = from;
    setZoom(index);
  }

  function closeZoom() {
    setZoom(null);
    opener.current?.focus({ preventScroll: true });
  }

  function dealAgain() {
    if (!deck) return;
    setOpening(deal(deck.cards, secureRandom));
    setDeals((n) => n + 1);
    setBottom(null);
    setZoom(null);
  }

  function takeMulligan() {
    if (!opening) return;
    setOpening(mulligan(opening, secureRandom));
    setDeals((n) => n + 1);
    setBottom(null);
  }

  function keepHand() {
    if (!opening) return;
    // A hand that needs no card on the bottom is kept at once; otherwise the cards for the bottom are chosen first.
    if (bottomCount(opening.mulligans) === 0) setOpening(keep(opening, []));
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
    setOpening(keep(opening, bottom));
    setBottom(null);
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
  const phase = !opening ? "loading" : opening.kept ? "kept" : bottom ? "bottoming" : "deciding";
  const need = opening ? bottomCount(opening.mulligans) : 0;

  return (
    <div className="ar ar-table">
      <div className="ar-top">
        <Link to="/arena" className="ar-link">
          ← Arena
        </Link>
        <h1 className="ar-title">{title}</h1>
      </div>

      <div className="ar-mat">
        <div className="ar-board">
          <div className="ar-zone">
            <span className="ar-zone-label">Command zone</span>
            {deck.commander ? (
              <div className="ar-slot" role="img" aria-label={`Commander: ${deck.commander}`}>
                <Face name={deck.commander} src={imageOf(deck.commander)} />
              </div>
            ) : (
              <div className="ar-slot ar-empty">No commander</div>
            )}
          </div>
          <div className="ar-zone">
            <span className="ar-zone-label">Library</span>
            <div className="ar-slot ar-library" aria-hidden="true">
              <span className="ar-library-count">{opening ? opening.library.length : deck.cards.length}</span>
            </div>
            <span className="ar-zone-note">{opening ? cards(opening.library.length) : cards(deck.cards.length)}</span>
          </div>
          <div className="ar-status" role="status" aria-live="polite">
            {phase === "loading" || !opening ? (
              <strong>Shuffling…</strong>
            ) : (
              <>
                <strong>
                  {phase === "kept" && "Hand kept"}
                  {phase === "bottoming" && `Choose ${cards(need)} for the bottom`}
                  {phase === "deciding" && (opening.mulligans === 0 ? "Opening hand" : opening.mulligans === 1 ? "Mulligan 1 (free)" : `Mulligan ${opening.mulligans}`)}
                </strong>
                <span>
                  {phase === "deciding" && opening.mulligans === 0 && "Keep these seven, or mulligan for a new seven. Your first mulligan is free."}
                  {phase === "deciding" && opening.mulligans === 1 && "The first mulligan is free, so a hand you keep now is still seven cards."}
                  {phase === "deciding" && opening.mulligans >= 2 && `Keeping this hand puts ${cards(need)} on the bottom of your library, so you would play with ${keepSize(opening.mulligans)}.`}
                  {phase === "bottoming" && bottom && `${bottom.length} of ${need} chosen. Tap a card to choose it, or tap it again to take it back.`}
                  {phase === "kept" && `${cards(opening.hand.length)} in hand and ${cards(opening.library.length)} in the library${opening.mulligans > 0 ? `, after ${opening.mulligans} ${opening.mulligans === 1 ? "mulligan" : "mulligans"}` : ""}.`}
                </span>
              </>
            )}
          </div>
        </div>

        <section className="ar-hand-area" aria-label="Your hand">
          {opening && (
            <ul className="ar-hand" key={deals}>
              {opening.hand.map((name, i) => {
                const chosen = bottom?.includes(i) ?? false;
                return (
                  <li key={i} style={{ "--i": i } as CSSProperties}>
                    <button
                      type="button"
                      className={`ar-card${chosen ? " is-bottom" : ""}`}
                      aria-pressed={bottom ? chosen : undefined}
                      aria-label={bottom ? `${name}, ${chosen ? "chosen for" : "put on"} the bottom` : `${name}, look closer`}
                      onClick={(e) => (bottom ? toggleBottom(i) : openZoom(i, e.currentTarget))}
                    >
                      <Face name={name} src={imageOf(name)} />
                      {chosen && <span className="ar-bottom-tag">Bottom</span>}
                    </button>
                    {bottom && (
                      <button type="button" className="ar-look" aria-label={`Look closer at ${name}`} onClick={(e) => openZoom(i, e.currentTarget)}>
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
        </section>
      </div>

      <div className="ar-actions">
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
        {phase === "kept" && (
          <>
            <button type="button" className="ar-btn ar-primary" onClick={dealAgain}>
              Play again
            </button>
            <Link to="/arena" className="ar-btn">
              Choose another deck
            </Link>
            <Link to={`/decks/${deck.id}`} className="ar-btn">
              Back to the deck
            </Link>
          </>
        )}
      </div>

      {zoom !== null && opening && opening.hand[zoom] !== undefined && (
        <Zoom
          name={opening.hand[zoom]}
          src={imageOf(opening.hand[zoom])}
          position={zoom}
          count={opening.hand.length}
          onPrev={() => setZoom((z) => (z === null ? z : Math.max(z - 1, 0)))}
          onNext={() => setZoom((z) => (z === null ? z : Math.min(z + 1, opening.hand.length - 1)))}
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

// One card, large, with the buttons to move to the one before and the one after it.
function Zoom({ name, src, position, count, onPrev, onNext, onClose }: { name: string; src: string | null; position: number; count: number; onPrev: () => void; onNext: () => void; onClose: () => void }) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    close.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div className="ar-zoom" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="ar-zoom-panel" role="dialog" aria-modal="true" aria-label={name}>
        <button ref={close} type="button" className="ar-zoom-close" aria-label="Close" onClick={onClose}>
          ×
        </button>
        <div className="ar-zoom-art">
          <Face name={name} src={src} />
        </div>
        <div className="ar-zoom-bar">
          <button type="button" className="ar-btn" onClick={onPrev} disabled={position === 0} aria-label="Previous card">
            ‹
          </button>
          <span>
            {name} <small>{position + 1} of {count}</small>
          </span>
          <button type="button" className="ar-btn" onClick={onNext} disabled={position === count - 1} aria-label="Next card">
            ›
          </button>
        </div>
      </div>
    </div>
  );
}
