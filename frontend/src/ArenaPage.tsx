import { Link } from "react-router-dom";
import { scryfallImageUrlById, type HubDeck } from "./api";
import ManaPips from "./ManaPips";
import { HAND_SIZE } from "./opening";
import { useHub } from "./useHub";
import "./arena.css";

// Arena: the place to try a deck out. This page is the first step: choose one of your decks. The deck then goes
// to the table (ArenaTable.tsx), where you draw an opening hand and keep it or mulligan.
export default function ArenaPage() {
  const { hub, error } = useHub();

  return (
    <div className="ar ar-pick">
      <h1 className="ar-title">Arena</h1>
      <p className="ar-lead">Choose a deck to draw an opening hand with. You can keep it or mulligan, as many times as you like.</p>

      {error && <div className="ar-error">{error}</div>}
      {hub === null && !error && <div className="ar-muted">Loading…</div>}
      {hub && hub.decks.length === 0 && <div className="ar-muted">No decks yet. Start one with "New deck".</div>}

      {hub && hub.decks.length > 0 && (
        <ul className="ar-decks">
          {hub.decks.map((deck) => (
            <li key={deck.id}>
              <DeckChoice deck={deck} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// The commander is not in the library, so a deck needs a hand's worth of cards besides it.
const libraryOf = (deck: HubDeck) => deck.card_count - (deck.commander ? 1 : 0);

function DeckChoice({ deck }: { deck: HubDeck }) {
  const playable = libraryOf(deck) >= HAND_SIZE;
  const body = (
    <>
      <div className="ar-deck-art">
        {deck.commander_id && <img src={scryfallImageUrlById(deck.commander_id, "art_crop")} alt="" loading="lazy" />}
      </div>
      <div className="ar-deck-text">
        <strong>{deck.title}</strong>
        <span className="ar-muted">
          {deck.commander ?? "No commander"} · {deck.card_count} cards
        </span>
        <ManaPips colors={deck.color_identity} size={14} />
        {!playable && <span className="ar-muted">Needs at least {HAND_SIZE} cards besides the commander.</span>}
      </div>
    </>
  );
  return playable ? (
    <Link to={`/arena/${deck.id}`} className="ar-deck">
      {body}
    </Link>
  ) : (
    <div className="ar-deck is-disabled" aria-disabled="true">
      {body}
    </div>
  );
}
