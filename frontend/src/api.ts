import { clearAiProblem, reportAiProblem } from "./aiStatus";
import type { SelectedPrinting } from "./printings";

// The backend is on the page's own address under /api: in production the backend serves the page too
// (server.py), and in development Vite sends /api to the backend on port 8000 (vite.config.ts).
const API_BASE = "/api";

// A path with a card name in its query string. The path is relative (API_BASE has no host), so it can't go
// through `new URL`, which needs a base.
function withName(path: string, name: string): string {
  return `${path}?${new URLSearchParams({ name })}`;
}

// fetch() itself rejects on a network-level failure (offline, DNS, a CORS
// block with no response at all) — distinct from a normal non-2xx
// response, which resolves fine and is handled by each call site's own
// `!res.ok` check. Every function below goes through this instead of a
// bare fetch() so both failure modes end up in the same place: a soft-
// fail function (returns null/[]) treats "no response" the same as a bad
// one, and a hard-fail function (throws) throws the same message either
// way — never an unhandled TypeError surfacing as an uncaught rejection
// at a lazy .then() call site with no .catch().
// Set by the sign-in state (authStore.ts), and called when the backend refuses a request because this
// browser isn't signed in: the session ended, or the password changed.
let unauthorizedHandler: (() => void) | null = null;
export function onUnauthorized(handler: () => void) {
  unauthorizedHandler = handler;
}

async function safeFetch(input: string | URL, init?: RequestInit): Promise<Response | null> {
  try {
    const res = await fetch(input, init);
    if (res.status === 401 && !String(input).includes("/auth/")) unauthorizedHandler?.();
    // A model call that failed for a reason outside the request (see
    // backend/ai_errors.py) is recorded once, here, for the whole page.
    if (!res.ok && (res.status === 429 || res.status === 502 || res.status === 503)) {
      const body = await res.clone().json().catch(() => null);
      if (typeof body?.code === "string" && body.code.startsWith("ai_")) reportAiProblem(body);
    }
    return res;
  } catch {
    return null;
  }
}

// The backend's own explanation of a refusal. A request it found malformed (a 422) comes with a list of
// problems instead of a sentence, so that gets the caller's wording.
function detailOf(body: { detail?: unknown } | null, fallback: string): string {
  return typeof body?.detail === "string" ? body.detail : fallback;
}

// What to tell the person when a request got no answer at all: offline, or the server is down.
export const UNREACHABLE = "The server didn't answer. Check your connection and try again.";

// The error for a request that failed, in words the person can use: the backend's own explanation when it
// gave one (a refused card, "Too many requests"), a plain line for a server fault, and `fallback` otherwise.
async function failure(res: Response | null, fallback: string): Promise<Error> {
  if (!res) return new Error(UNREACHABLE);
  const body = await res.json().catch(() => null);
  if (typeof body?.detail === "string") return new Error(body.detail);
  if (res.status >= 500) return new Error("The server had a problem. Try again in a moment.");
  return new Error(fallback);
}

// Asks the backend whether the model can be reached right now, without sending
// anyone's message. Clears the page-wide problem if it can. Returns null when
// it can, otherwise why not.
export async function checkAi(): Promise<string | null> {
  const res = await safeFetch(`${API_BASE}/ai/status`);
  if (!res) return UNREACHABLE;
  if (res.ok) {
    clearAiProblem();
    return null;
  }
  const body = await res.json().catch(() => null);
  return detailOf(body, "The Doctor still isn't available.");
}

export type MessageBlock =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> }
  | { type: "tool_result"; tool_use_id: string; content: string };

export type Message = {
  role: "user" | "assistant";
  content: string | MessageBlock[];
};

export type Deck = {
  id: string;
  name: string | null;
  commander: string | null;
  commander_color_identity: string[];
  cards: string[];
  // Cards the owner marked as keepers — never offered as cut candidates.
  keep: string[];
  messages: Message[];
  // The printing used for each card, by card name (see printings.ts). Visitors see these too.
  printings: Record<string, SelectedPrinting>;
  // Public decks are on the browse page and open to anyone; a private deck is its owner's alone.
  public: boolean;
  updated_at: string;
  // Counts saves; the backend refuses to save over a version it hasn't seen.
  version: number;
};

export function extractText(content: string | MessageBlock[]): string {
  if (typeof content === "string") return content;
  return content
    .filter((block): block is Extract<MessageBlock, { type: "text" }> => block.type === "text")
    .map((block) => block.text)
    .join("");
}

// A new deck, optionally named and with its commander set. A commander that can't lead is refused with
// the reason, and no deck is made.
export async function createDeck(options?: { name?: string; commander?: string; public?: boolean }): Promise<Deck> {
  const res = await safeFetch(
    `${API_BASE}/decks`,
    options ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(options) } : { method: "POST" },
  );
  if (!res) throw new Error(UNREACHABLE);
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(typeof body?.detail === "string" ? body.detail : "Couldn't create the deck.");
  }
  return res.json();
}

// The decks without their chat history: `messages` is empty on every one. Open a deck (getDeck) for its conversation.
// Makes a deck public (on the browse page, open to anyone) or private (its owner's alone).
export async function setDeckVisibility(id: string, isPublic: boolean): Promise<Deck> {
  const res = await safeFetch(`${API_BASE}/decks/${encodeURIComponent(id)}/visibility`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ public: isPublic }),
  });
  if (!res) throw new Error(UNREACHABLE);
  if (!res.ok) throw new Error(detailOf(await res.json().catch(() => null), "Couldn't change who can see this deck."));
  return res.json();
}

// One deck on the browse page.
export type PublicDeckSummary = {
  id: string;
  title: string;
  commander: string;
  commander_id: string | null;
  color_identity: string[];
  card_count: number;
  price_usd: number;
  owner_name: string | null;
  updated_at: string;
};

export type PublicDeckList = { decks: PublicDeckSummary[]; total: number };

// The decks anyone can browse, without signing in. Throws a sentence to show when it can't.
export async function listPublicDecks(options: { q?: string; sort?: "updated" | "name"; limit?: number; offset?: number } = {}): Promise<PublicDeckList> {
  const params = new URLSearchParams();
  if (options.q?.trim()) params.set("q", options.q.trim());
  if (options.sort) params.set("sort", options.sort);
  if (options.limit) params.set("limit", String(options.limit));
  if (options.offset) params.set("offset", String(options.offset));
  const res = await safeFetch(`${API_BASE}/public/decks?${params}`);
  if (!res) throw new Error(UNREACHABLE);
  if (res.status === 429) throw new Error("Slow down a little: too many requests. Try again in a moment.");
  if (!res.ok) throw new Error("Couldn't load the decks. Try again.");
  return res.json();
}

// Sets the signed-in user's username, which is what other people see beside their public decks.
// Throws what to tell the person if it won't do.
export async function saveUsername(username: string): Promise<string> {
  const res = await safeFetch(`${API_BASE}/account/username`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username }),
  });
  if (!res) throw new Error(UNREACHABLE);
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(res.status === 422 ? "A username is 3 to 24 characters: letters, numbers, hyphens and underscores." : detailOf(body, "Couldn't save that username."));
  return body.username;
}

export async function listDecks(): Promise<Deck[]> {
  const res = await safeFetch(`${API_BASE}/decks`);
  if (!res || !res.ok) throw new Error("failed to list decks");
  return res.json();
}

export async function deleteDeck(id: string): Promise<void> {
  const res = await safeFetch(`${API_BASE}/decks/${id}`, { method: "DELETE" });
  if (!res || !res.ok) throw new Error("failed to delete deck");
}

export async function duplicateDeck(id: string): Promise<Deck> {
  const res = await safeFetch(`${API_BASE}/decks/${id}/duplicate`, { method: "POST" });
  if (!res || !res.ok) throw new Error("failed to duplicate deck");
  return res.json();
}

export async function getDeck(id: string): Promise<Deck | null> {
  const res = await safeFetch(`${API_BASE}/decks/${id}`);
  if (!res) throw new Error("failed to load deck");
  if (res.status === 404) return null;
  if (!res.ok) throw new Error("failed to load deck");
  return res.json();
}

// Sets the printing used for each named card, or clears it where the value is null. The choices are kept
// with the deck, so anyone who opens its page sees the same printings.
export async function setDeckPrintings(id: string, printings: Record<string, SelectedPrinting | null>): Promise<Deck> {
  const res = await safeFetch(`${API_BASE}/decks/${id}/printings`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ printings }),
  });
  if (!res || !res.ok) throw new Error("Couldn't save that printing. Try again.");
  return res.json();
}

// What anyone can see of a deck without signing in: the list, and nothing that could change the deck
// or use the Doctor on it.
export type PublicDeck = {
  name: string | null;
  commander: string | null;
  commander_color_identity: string[];
  cards: string[];
  printings: Record<string, SelectedPrinting>;
  // The builder's username, or null if they haven't chosen one. Never their email.
  owner_name: string | null;
  updated_at: string;
};

// The deck at this address as a stranger sees it, or null if there is none.
export async function getPublicDeck(deckId: string): Promise<PublicDeck | null> {
  const res = await safeFetch(`${API_BASE}/public/decks/${encodeURIComponent(deckId)}`);
  if (!res) throw new Error("failed to load deck");
  if (res.status === 404) return null;
  if (!res.ok) throw new Error("failed to load deck");
  return res.json();
}

export type AuthStatus = { required: boolean; configured: boolean; signed_in: boolean; email: string | null; username: string | null };

// Whether the backend asks for a sign-in, and whether this browser has signed in. Null when the
// backend can't be reached.
export async function getAuthStatus(): Promise<AuthStatus | null> {
  const res = await safeFetch(`${API_BASE}/auth/status`);
  if (!res || !res.ok) return null;
  return res.json();
}

// Who it signed in (null when the backend asks for no sign-in), or what to tell the person.
export type LoginResult = { email: string | null; username: string | null } | { error: string };

export async function logIn(email: string, password: string): Promise<LoginResult> {
  const res = await safeFetch(`${API_BASE}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (!res) return { error: UNREACHABLE };
  const body = await res.json().catch(() => null);
  if (res.ok) return { email: typeof body?.email === "string" ? body.email : null, username: typeof body?.username === "string" ? body.username : null };
  if (res.status === 401) return { error: "Incorrect email or password." };
  if (res.status === 429) {
    const minutes = Math.max(1, Math.ceil(Number(res.headers.get("Retry-After")) / 60));
    return { error: `Too many attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.` };
  }
  if (res.status === 422) return { error: "Enter your email and password." };
  return { error: typeof body?.detail === "string" ? body.detail : "Couldn't sign in. Try again." };
}

export async function logOut(): Promise<void> {
  await safeFetch(`${API_BASE}/auth/logout`, { method: "POST" });
}

export async function sendMessage(id: string, message: string): Promise<{ reply: string; deck: Deck }> {
  const res = await safeFetch(`${API_BASE}/decks/${id}/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message }),
  });
  if (!res) throw new Error(UNREACHABLE);
  if (!res.ok) {
    // Model failures are already recorded page-wide by safeFetch; the message is
    // the backend's own explanation of what went wrong.
    const body = await res.json().catch(() => null);
    throw new Error(detailOf(body, "That message didn't go through."));
  }
  return res.json();
}

async function postCardName(url: string, name: string): Promise<Deck> {
  const res = await safeFetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  if (!res || !res.ok) throw await failure(res, "That didn't work.");
  return res.json();
}

export function setCommander(deckId: string, name: string): Promise<Deck> {
  return postCardName(`${API_BASE}/decks/${deckId}/commander`, name);
}

export function renameDeck(deckId: string, name: string): Promise<Deck> {
  return postCardName(`${API_BASE}/decks/${deckId}/name`, name);
}

export function addCard(deckId: string, name: string): Promise<Deck> {
  return postCardName(`${API_BASE}/decks/${deckId}/cards`, name);
}

export async function removeCard(deckId: string, name: string): Promise<Deck> {
  const res = await safeFetch(withName(`${API_BASE}/decks/${deckId}/cards`, name), { method: "DELETE" });
  if (!res || !res.ok) throw await failure(res, "That didn't work.");
  return res.json();
}

// Atomic on the backend: the replacement is validated against the deck as it
// will be once the cut is gone, and both changes are saved together or not
// at all — a rejected swap leaves the deck exactly as it was.
export async function swapCards(deckId: string, remove: string, add: string): Promise<Deck> {
  const res = await safeFetch(`${API_BASE}/decks/${deckId}/swap`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ remove, add }),
  });
  if (!res || !res.ok) {
    const body = await res?.json().catch(() => null);
    throw new Error(detailOf(body, "Couldn't swap those cards."));
  }
  return res.json();
}

export function keepCard(deckId: string, name: string): Promise<Deck> {
  return postCardName(`${API_BASE}/decks/${deckId}/keep`, name);
}

export async function unkeepCard(deckId: string, name: string): Promise<Deck> {
  const res = await safeFetch(withName(`${API_BASE}/decks/${deckId}/keep`, name), { method: "DELETE" });
  if (!res || !res.ok) throw await failure(res, "That didn't work.");
  return res.json();
}

export type BulkAddResult = { deck: Deck; added: number; failed: number; error: string | null };

export async function bulkAddCards(deckId: string, name: string, count: number): Promise<BulkAddResult> {
  const res = await safeFetch(`${API_BASE}/decks/${deckId}/cards/bulk`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, count }),
  });
  if (!res || !res.ok) throw await failure(res, "That didn't work.");
  return res.json();
}

export type ImportCardsResult = {
  deck: Deck;
  added: number;
  failed: { name: string; error: string }[];
};

// One request for the whole pasted decklist (every name + quantity at
// once) rather than one bulkAddCards call per unique name — same
// single-deck-load/save-cycle reasoning as every other bulk mutation
// here.
export async function importCards(
  deckId: string,
  entries: { name: string; quantity: number }[],
): Promise<ImportCardsResult> {
  const res = await safeFetch(`${API_BASE}/decks/${deckId}/cards/import`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ entries }),
  });
  if (!res || !res.ok) throw await failure(res, "That didn't work.");
  return res.json();
}

// id is the card's Scryfall id when the backend's card cache has it, so art
// can be shown without a lookup.
export type Recommendation = { name: string; reason: string; price_usd: string | null; id?: string | null };

export type Suggestions = {
  generated_at: string;
  // True when the deck's cards differ from what these were written for.
  deck_changed: boolean;
  recommendations: Recommendation[];
};

// Reads only — never triggers generation, so opening a deck can't spend
// LLM tokens by itself. null means none have been generated for this deck.
export async function getSuggestions(deckId: string): Promise<Suggestions | null> {
  const res = await safeFetch(`${API_BASE}/decks/${deckId}/suggestions`);
  if (!res || !res.ok) throw new Error("Couldn't load suggestions.");
  const data = await res.json();
  return data.suggestions;
}

// Runs the AI suggestion loop (~10s, costs tokens) and stores the result.
export async function refreshSuggestions(deckId: string): Promise<Suggestions> {
  const res = await safeFetch(`${API_BASE}/decks/${deckId}/suggestions/refresh`, { method: "POST" });
  if (!res || !res.ok) {
    const body = await res?.json().catch(() => null);
    throw new Error(detailOf(body, "Couldn't get suggestions. Try again."));
  }
  const data = await res.json();
  return data.suggestions;
}

// A swap the Doctor recommends, with the two reasons that make it one: why
// the card goes, and why players run its replacement with this commander.
// source is "data" when it is one of the pairs the statistics flagged, and
// "doctor" when the Doctor chose the swap (or the replacement) itself.
export type CutSwap = {
  cut: string;
  add: string;
  reason_cut: string;
  reason_add: string;
  source: "data" | "doctor";
  price_usd: string | null;
  add_id?: string | null;
};

// A flagged card the Doctor would keep, and why.
export type CutKept = { cut: string; reason_cut: string };

export type Cuts = {
  generated_at: string;
  // True when the deck's cards differ from what the review was written for.
  deck_changed: boolean;
  swaps: CutSwap[];
  kept: CutKept[];
};

// What the Doctor is asked to review: pairs the ranking flagged (with why, in
// words) and the deck's composition against the standard mix.
export type CutReviewRequest = {
  candidates: { cut: string; add: string; flag: string }[];
  health: { label: string; count: number; target: number[]; cards: string[] }[];
};

// Reads only — never triggers a review. null means none has been run for
// this deck.
export async function getCuts(deckId: string): Promise<Cuts | null> {
  const res = await safeFetch(`${API_BASE}/decks/${deckId}/cuts`);
  if (!res || !res.ok) throw new Error("Couldn't load the Doctor's review.");
  const data = await res.json();
  return data.cuts;
}

// Has the Doctor review the flagged swaps (about a minute, costs tokens) and
// stores the result.
export async function reviewCuts(deckId: string, request: CutReviewRequest): Promise<Cuts> {
  const res = await safeFetch(`${API_BASE}/decks/${deckId}/cuts/review`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
  if (!res || !res.ok) {
    const body = await res?.json().catch(() => null);
    throw new Error(detailOf(body, "Couldn't get the Doctor's review. Try again."));
  }
  const data = await res.json();
  return data.cuts;
}

// One of the Doctor's orders on the landing page: a recommended swap from one
// of the decks' stored reviews, with what the page needs to show it.
export type HubOrder = CutSwap & {
  deck_id: string;
  deck_title: string;
  rank_in_deck: number;
  cut_id: string | null;
  cut_inclusion: number | null;
  add_inclusion: number | null;
  add_synergy: number | null;
  deck_changed: boolean;
};

// A card from a newly released set that the Doctor thinks could work in a deck,
// and how.
export type Discovery = {
  name: string;
  id: string;
  why: string;
  works_with: string[];
  price_usd: string | null;
  mana_cost: string | null;
  type_line: string;
  rarity: string | null;
  set: string;
};

export type DeckDiscoveries = {
  generated_at: string;
  picks: Discovery[];
  // False once a newer set has been released than the one these were found in.
  current: boolean;
};

// A commander from a newly released set that the Doctor thinks this player
// would enjoy building around. edhrec_decks and pairs_with are EDHREC's own
// numbers and top-synergy cards for it, not the Doctor's claims.
export type CommanderPick = {
  name: string;
  id: string;
  why: string;
  // Commanders of the player's own decks this one is in the spirit of; empty
  // when it is a different direction.
  like_decks: string[];
  price_usd: string | null;
  mana_cost: string | null;
  type_line: string;
  color_identity: string[];
  rarity: string | null;
  set: string;
  edhrec_decks: number | null;
  pairs_with: string[];
};

export type NewCommanders = {
  generated_at: string;
  picks: CommanderPick[];
  // False once a newer set is out, or the player's decks have changed.
  current: boolean;
};

export type HubDeck = {
  id: string;
  title: string;
  commander: string | null;
  commander_id: string | null;
  color_identity: string[];
  card_count: number;
  price_usd: number;
  updated_at: string;
  public: boolean;
  // null until the Doctor has looked through the newest sets for this deck.
  discoveries: DeckDiscoveries | null;
  // null until the Doctor has reviewed the deck.
  review: { swaps: number; kept: number; generated_at: string; deck_changed: boolean } | null;
};

export type Hub = {
  commanders: NewCommanders | null;
  // The newest two releases that have new cards: every set in them, and each release
  // on its own (a main set and its Commander set are one release), newest first.
  latest_sets: {
    released_at: string;
    sets: { code: string; name: string }[];
    releases: { released_at: string; title: string; sets: { code: string; name: string }[] }[];
  } | null;
  orders: HubOrder[];
  more_swaps: number;
  decks: HubDeck[];
};

// Has the Doctor look through the newest sets for commanders this player would
// enjoy (about a minute, costs tokens) and stores the result.
export async function refreshNewCommanders(): Promise<NewCommanders> {
  const res = await safeFetch(`${API_BASE}/commanders/new/refresh`, { method: "POST" });
  if (!res || !res.ok) {
    const body = await res?.json().catch(() => null);
    throw new Error(detailOf(body, "Couldn't look through the new commanders. Try again."));
  }
  const data = await res.json();
  return data.commanders;
}

// Has the Doctor look through the newest sets for cards that could work in
// this deck (about a minute, costs tokens) and stores the result.
export async function refreshDiscoveries(deckId: string): Promise<DeckDiscoveries> {
  const res = await safeFetch(`${API_BASE}/decks/${deckId}/discoveries/refresh`, { method: "POST" });
  if (!res || !res.ok) {
    const body = await res?.json().catch(() => null);
    throw new Error(detailOf(body, "Couldn't look through the new cards. Try again."));
  }
  const data = await res.json();
  return data.discoveries;
}

// Everything the landing page shows, in one read of what's stored — it never
// spends tokens.
export async function getHub(): Promise<Hub> {
  const res = await safeFetch(`${API_BASE}/hub`);
  if (!res || !res.ok) throw new Error("Couldn't load your decks.");
  return res.json();
}

// One card from EDHREC's per-commander data. inclusion is 0–1: the share of
// decks that *could* have played the card which did (num_decks /
// potential_decks), EDHREC's own definition.
export type EdhrecCard = {
  name: string;
  id: string | null;
  category: string;
  inclusion: number;
  synergy: number;
  lift: number;
  num_decks: number;
  potential_decks: number;
  game_changer: boolean;
  is_new: boolean;
};

export type CommanderIncludes =
  | { available: true; num_decks: number; cards: EdhrecCard[] }
  | { available: false; reason: string };

export async function getCommanderIncludes(commander: string): Promise<CommanderIncludes> {
  const res = await safeFetch(`${API_BASE}/edhrec/commander?name=${encodeURIComponent(commander)}`);
  if (!res || !res.ok) return { available: false, reason: "Couldn't reach the Deck Doctor backend." };
  return res.json();
}

// The user's owned-card collection — tracked by name only, no quantity or
// printing (see collection.py). A plain deduplicated set, not scoped to any
// deck, so it's fetched once per page rather than per deck.
export async function getCollection(): Promise<string[]> {
  const res = await safeFetch(`${API_BASE}/collection`);
  if (!res || !res.ok) throw new Error("Couldn't load your collection.");
  const data = await res.json();
  return data.cards;
}

export async function addToCollection(name: string): Promise<string[]> {
  const res = await safeFetch(`${API_BASE}/collection`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  if (!res || !res.ok) throw await failure(res, "Couldn't update your collection.");
  const data = await res.json();
  return data.cards;
}

// One backend call for the whole batch rather than one addToCollection per
// card — avoids firing dozens of overlapping requests at a JSON file with
// no per-write locking (same read-modify-write race noted for deck.py).
export async function addManyToCollection(names: string[]): Promise<string[]> {
  const res = await safeFetch(`${API_BASE}/collection/bulk`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ names }),
  });
  if (!res || !res.ok) throw await failure(res, "Couldn't update your collection.");
  const data = await res.json();
  return data.cards;
}

export async function removeFromCollection(name: string): Promise<string[]> {
  const res = await safeFetch(withName(`${API_BASE}/collection`, name), { method: "DELETE" });
  if (!res || !res.ok) throw await failure(res, "Couldn't update your collection.");
  const data = await res.json();
  return data.cards;
}

// Confirmed via Scryfall's /symbology endpoint: mana symbol SVGs are served
// at this predictable path, one file per WUBRG letter (plus C for colorless).
export function scryfallManaSymbolUrl(letter: string): string {
  return `https://svgs.scryfall.io/card-symbols/${letter}.svg`;
}

// Card art is served straight from Scryfall's image host, keyed by the
// card's own id — never through api.scryfall.com. The API's
// /cards/named?format=image redirect (what this used to be) is the
// rate-limited 2/sec endpoint, so a page of tiles (or one lazy-load burst)
// tripped a 429 and rendered broken images; Scryfall's docs state the
// *.scryfall.io hosts have no rate limit at all. This URL is exactly the
// official image_uris front-face URL minus its trailing ?timestamp
// cache-buster (verified by curl for normal, transform and split cards),
// and the host sends cache-control max-age of a year, so the browser's own
// cache keeps every image after the first load. Only a double-faced card has
// a "back" (CardInfo.hasBack); asking for any other card's is a 404.
export type ImageVersion = "small" | "normal" | "art_crop";
export type CardFace = "front" | "back";

export function scryfallImageUrlById(id: string, version: ImageVersion = "small", face: CardFace = "front"): string {
  return `https://cards.scryfall.io/${version}/${face}/${id[0]}/${id[1]}/${id}.jpg`;
}

export type Printing = {
  id: string;
  setName: string;
  // The set's code ("2x2") and the card's number in it ("472").
  set: string | null;
  collectorNumber: string | null;
  releasedAt: string | null;
  priceUsd: string | null;
  // The foil copy's price (the etched one's, if that is the only foil), and the
  // finishes the printing comes in: "nonfoil", "foil", "etched".
  priceUsdFoil: string | null;
  finishes: string[];
  // "Borderless", "Showcase", "Foil only" and the like; empty for a plain printing.
  treatments: string[];
};

// Every printing of a card by exact name, newest first, via the backend's
// cache (card_details.py) rather than a Scryfall search from the browser on
// every picker open. All of them, however many: a basic land has hundreds.
// null means the lookup failed with nothing cached — distinct from [], a
// real "no printings found".
export async function getPrintings(name: string): Promise<Printing[] | null> {
  const res = await safeFetch(`${API_BASE}/cards/printings?name=${encodeURIComponent(name)}`);
  if (!res || !res.ok) return null;
  return (await res.json()).printings;
}

export async function scryfallAutocomplete(query: string): Promise<string[]> {
  if (query.trim().length < 2) return [];
  const res = await safeFetch(`https://api.scryfall.com/cards/autocomplete?q=${encodeURIComponent(query)}`);
  if (!res || !res.ok) return [];
  const data = await res.json();
  return data.data ?? [];
}

export type CardInfo = {
  id: string | null;
  typeLine: string | null;
  priceUsd: string | null;
  // Scryfall's own legalities.commander value: "legal" | "not_legal" |
  // "banned" | "restricted".
  legality: string | null;
  oracleText: string | null;
  // Colors the card's identity includes, as WUBRG letters.
  colorIdentity?: string[];
  // "{2}{U}{B}"; empty for a land. Absent on cards cached before it was recorded.
  manaCost?: string | null;
  cmc?: number | null;
  // What the card can tap for, as WUBRGC letters; [] for a card that makes no mana. Absent on cards cached before it
  // was recorded, which the backend fills in the next time the deck's cards are looked up.
  producedMana?: string[];
  // Whether there is a picture of a back side to turn the card over to. Missing on a card cached before this was
  // recorded, which the backend fills in if the card can have one.
  hasBack?: boolean;
  // Whether either side can be played from the hand (a modal double-faced card). Filled in along with hasBack.
  modal?: boolean;
  // Scryfall's full name, "Front // Back" for a card with two faces.
  name?: string;
};

// Used to bucket the ledger by card type (Creatures/Instants/Lands/...), to
// total up the deck's price, and to fill in the card detail modal (price/
// legality/oracle text/id). Unlike every other Scryfall-ish call in this
// file, this one goes through our *own* backend (see card_cache.py)
// instead of hitting Scryfall directly from the browser — a card's type
// line/oracle text/legality essentially never change and price moves
// slowly, so there's no reason to re-fetch the same ~100 deck names from
// Scryfall on every single page load, which is what was reliably tripping
// Scryfall's rate limit on ordinary use of a full deck. The backend
// caches by name and serves the cache on every call unless `refresh` is
// set (wired to a "Refresh card data" action, not a default).
export async function getCardInfo(name: string, refresh = false): Promise<CardInfo | null> {
  const params = new URLSearchParams({ name });
  if (refresh) params.set("refresh", "1");
  const res = await safeFetch(`${API_BASE}/cards?${params.toString()}`);
  if (!res || !res.ok) return null;
  const data = await res.json();
  return data.info;
}

export type CardInfoBatchResult = {
  info: Record<string, CardInfo>;
  // Confirmed Scryfall 404s (genuinely not a real card / a typo) versus
  // names a lookup attempt simply failed on (almost always the rate
  // limit, worth retrying) — see card_cache.py's own docstring. A plain
  // "is this name in info" check can't tell these apart, which matters a
  // lot right after a big batch (importing a pasted decklist): a
  // rate-limited burst shouldn't read as "half these names are typos".
  notFound: string[];
  failed: string[];
};

export async function getCardInfoBatch(names: string[], refresh = false): Promise<CardInfoBatchResult> {
  if (names.length === 0) return { info: {}, notFound: [], failed: [] };
  const res = await safeFetch(`${API_BASE}/cards/batch`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ names, refresh }),
  });
  if (!res || !res.ok) return { info: {}, notFound: [], failed: [...names] };
  const data = await res.json();
  return { info: data.info, notFound: data.not_found, failed: data.failed };
}

export type Ruling = { source: string; publishedAt: string; comment: string };

// Rulings live at a separate Scryfall endpoint keyed by the card's own id
// (confirmed via its `rulings_uri` field), not on the card object itself —
// fetched lazily when the card detail modal opens rather than folded into
// getCardInfo's batch fetch, since most cards have none and the whole
// deck doesn't need them up front. Served from the backend's cache
// (card_details.py); null means the lookup failed with nothing cached,
// distinct from [] ("this card has no rulings").
export async function getRulings(id: string): Promise<Ruling[] | null> {
  const res = await safeFetch(`${API_BASE}/cards/rulings?id=${encodeURIComponent(id)}`);
  if (!res || !res.ok) return null;
  return (await res.json()).rulings;
}

// The public deck page's own versions of the two card lookups above. They answer for the cards in
// that deck only, so they need no sign-in.
export async function getPublicCardInfoBatch(deckId: string, names: string[]): Promise<CardInfoBatchResult> {
  if (names.length === 0) return { info: {}, notFound: [], failed: [] };
  const res = await safeFetch(`${API_BASE}/public/decks/${encodeURIComponent(deckId)}/cards`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ names }),
  });
  if (!res || !res.ok) return { info: {}, notFound: [], failed: [...names] };
  const data = await res.json();
  return { info: data.info, notFound: data.not_found, failed: data.failed };
}

export async function getPublicRulings(deckId: string, id: string): Promise<Ruling[] | null> {
  const res = await safeFetch(`${API_BASE}/public/decks/${encodeURIComponent(deckId)}/rulings?id=${encodeURIComponent(id)}`);
  if (!res || !res.ok) return null;
  return (await res.json()).rulings;
}

export type SearchCard = {
  id: string;
  name: string;
  typeLine: string | null;
  priceUsd: string | null;
  colorIdentity: string[];
};

export type SearchResult = { cards: SearchCard[]; hasMore: boolean; totalCards: number };

// The card-search page's browser, built on Scryfall's own search syntax
// (confirmed piece by piece via curl: bare terms match name, c:/id: default
// to "at least these colors" with =/<=/>= for exact/subset/superset, cmc
// range is two separate clauses, t:/o:/set: are substring-ish operators).
// A search with zero matches is a real, valid outcome Scryfall reports as
// an HTTP 404 with code "not_found" — distinguished here from an actual
// request failure so the page can show "no results" instead of an error.
export type SortOrder = "name" | "usd" | "color";
export type SortDir = "asc" | "desc";

// order=color/usd confirmed via curl alongside the default order=name —
// Scryfall sorts color in WUBRG order (ascending starts at White) and usd
// by real market price.
export async function scryfallSearchCards(
  query: string,
  page: number,
  order: SortOrder = "name",
  dir: SortDir = "asc",
): Promise<SearchResult> {
  const params = new URLSearchParams({ q: query, order, dir, page: String(page) });
  const res = await safeFetch(`https://api.scryfall.com/cards/search?${params.toString()}`);
  if (!res) throw new Error("Search failed. Try again.");
  if (res.status === 404) return { cards: [], hasMore: false, totalCards: 0 };
  if (res.status === 400) {
    // A query Scryfall can't read: its reason ("unknown keyword", an unclosed bracket) says what to fix.
    const body = await res.json().catch(() => null);
    throw new Error(typeof body?.details === "string" ? body.details : "Search failed. Try again.");
  }
  if (!res.ok) throw new Error("Search failed. Try again.");
  const data = await res.json();
  return {
    cards: (data.data ?? []).map(
      (c: { id: string; name: string; type_line?: string; prices?: { usd?: string }; color_identity?: string[] }) => ({
        id: c.id,
        name: c.name,
        typeLine: c.type_line ?? null,
        priceUsd: c.prices?.usd ?? null,
        colorIdentity: c.color_identity ?? [],
      }),
    ),
    hasMore: data.has_more ?? false,
    totalCards: data.total_cards ?? 0,
  };
}

// "Only my collection" folds the owned-card list into the query as an
// exact-name OR-clause, ANDed onto whatever real filter is already
// there (or standing alone with none) — but Scryfall's parser hard-caps
// a query at around 36 boolean terms (confirmed via curl: a 36-name
// clause parses fine, 37 fails with "Your search contains unclosed
// parentheses", regardless of query length or how the terms are
// grouped/nested). COLLECTION_CHUNK_SIZE stays well under that so a
// query with several other real filter terms still has headroom, and
// each chunk needs only one Scryfall request (a chunk of exact names can
// never match more than its own size, well under one results page).
const COLLECTION_CHUNK_SIZE = 25;

function collectionClause(names: string[]): string {
  return `(${names.map((name) => `!"${name}"`).join(" or ")})`;
}

function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
}

// Computes the true, complete intersection of a (possibly empty) real
// Scryfall query with the owned-card list, so a caller can sort/paginate
// the *whole* matching set locally — never a page that's empty just
// because the matches happened to sort onto a different Scryfall page.
export async function scryfallSearchOwnedCards(query: string, ownedNames: string[]): Promise<SearchCard[]> {
  if (ownedNames.length === 0) return [];
  const chunks = chunk(ownedNames, COLLECTION_CHUNK_SIZE);
  const results: SearchCard[] = [];
  const concurrency = 4;
  for (let i = 0; i < chunks.length; i += concurrency) {
    const batch = chunks.slice(i, i + concurrency);
    const fetched = await Promise.all(
      batch.map((names) => scryfallSearchCards(query ? `${query} ${collectionClause(names)}` : collectionClause(names), 1)),
    );
    fetched.forEach((r) => results.push(...r.cards));
  }
  return results;
}

export type ScryfallSet = { code: string; name: string };

// Set types excluded here are ones that don't help a deckbuilder narrow
// down a search (blank-backed tokens, box toppers, oversized vanguard/
// archenemy cards) — everything else (expansions, core sets, Commander
// precons, masters/reprint sets, etc.) stays.
const IRRELEVANT_SET_TYPES = new Set(["token", "memorabilia", "minigame", "vanguard"]);

let cachedSets: ScryfallSet[] | null = null;

// Fetched once per session and cached in memory — the set list (1000+
// entries) doesn't change while the app is open, and every visit to the
// search page needs it for the set filter's dropdown.
export async function scryfallSets(): Promise<ScryfallSet[]> {
  if (cachedSets) return cachedSets;
  const res = await safeFetch("https://api.scryfall.com/sets");
  if (!res || !res.ok) return [];
  const data = await res.json();
  const sets = (data.data ?? [])
    .filter((s: { set_type: string; digital: boolean }) => !IRRELEVANT_SET_TYPES.has(s.set_type) && !s.digital)
    .map((s: { code: string; name: string }) => ({ code: s.code, name: s.name }));
  cachedSets = sets;
  return sets;
}

// What the Doctor's model calls have used, from the backend's usage log. Costs are estimates from token
// counts and published rates.
export type UsageTotals = { calls: number; usd: number; input: number; output: number; cache_read: number; cache_write: number };
export type UsageCall = {
  at: string;
  feature: string;
  model: string;
  input: number;
  output: number;
  cache_read: number;
  cache_write: number;
  usd: number;
  seconds: number | null;
  stop: string | null;
};
export type Usage = {
  today_usd: number;
  today: UsageTotals;
  // null when no daily limit is set.
  daily_budget_usd: number | null;
  resets_in_seconds: number;
  // Keyed by UTC date ("2026-11-09") and by feature ("chat", "structured:review_cuts").
  by_day: Record<string, UsageTotals>;
  by_feature: Record<string, UsageTotals>;
  // Newest first.
  recent: UsageCall[];
  settings: { model: string; chat_effort: string; max_tool_rounds: number };
};

export async function getUsage(days: number, recent: number): Promise<Usage> {
  const res = await safeFetch(`${API_BASE}/usage?days=${days}&recent=${recent}`);
  if (!res) throw new Error(UNREACHABLE);
  if (!res.ok) throw new Error("Couldn't load the usage.");
  return res.json();
}
