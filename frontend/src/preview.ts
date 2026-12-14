// Where the large preview of a card goes while the pointer is over the card. Arena (ArenaTable.tsx) shows it.
//
// The preview keeps clear of the card it shows, and of the neighbors where it can: a card in the hand gets it above
// the hand, so the cards beside it stay in reach, and any other card gets it to its side. It stays inside the window.

// A card's place in the window, in pixels from the window's top left corner.
export type Box = { left: number; top: number; right: number; bottom: number };
export type Size = { width: number; height: number };
export type Prefer = "above" | "side";

export const PREVIEW_WIDTH = 288;
// The space left between the preview and the edge of the window, and between it and the card.
export const MARGIN = 8;
export const GAP = 10;
// A card is 488 wide and 680 tall.
const CARD_RATIO = 680 / 488;

// The size of the preview: PREVIEW_WIDTH wide, in the shape of a card, and smaller if the window is too short or too
// narrow to hold that.
export function previewSize(view: Size): Size {
  const width = Math.max(0, Math.min(PREVIEW_WIDTH, (view.height - 2 * MARGIN) / CARD_RATIO, view.width - 2 * MARGIN));
  return { width, height: width * CARD_RATIO };
}

// Keeps `value` between `low` and `high`, and at `low` if there is no room between them.
const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), Math.max(low, high));

type Spot = { left: number; top: number };

// The top left corner of the preview for a card at `anchor`. Of the four places, above, below, right and left of the
// card, it takes the first that fits in the window, in the order `prefer` gives; if none does, it is centered on the
// card, which covers it.
export function placePreview(anchor: Box, size: Size, view: Size, prefer: Prefer): Spot {
  const centerX = (anchor.left + anchor.right) / 2;
  const centerY = (anchor.top + anchor.bottom) / 2;
  const x = (left: number) => clamp(left, MARGIN, view.width - size.width - MARGIN);
  const y = (top: number) => clamp(top, MARGIN, view.height - size.height - MARGIN);
  const places: Record<"above" | "below" | "right" | "left", () => Spot | null> = {
    above: () => {
      const top = anchor.top - GAP - size.height;
      return top >= MARGIN ? { left: x(centerX - size.width / 2), top } : null;
    },
    below: () => {
      const top = anchor.bottom + GAP;
      return top + size.height <= view.height - MARGIN ? { left: x(centerX - size.width / 2), top } : null;
    },
    right: () => {
      const left = anchor.right + GAP;
      return left + size.width <= view.width - MARGIN ? { left, top: y(centerY - size.height / 2) } : null;
    },
    left: () => {
      const left = anchor.left - GAP - size.width;
      return left >= MARGIN ? { left, top: y(centerY - size.height / 2) } : null;
    },
  };
  const order = prefer === "above" ? (["above", "below", "right", "left"] as const) : (["right", "left", "above", "below"] as const);
  for (const place of order) {
    const spot = places[place]();
    if (spot) return spot;
  }
  return { left: x(centerX - size.width / 2), top: y(centerY - size.height / 2) };
}
