/**
 * Tests for where the card preview goes (frontend/src/preview.ts). It is plain TypeScript, so Node runs it as it is
 * (Node 22.18 or later; on 22.6 to 22.17 add --experimental-strip-types). Run with
 *
 *     node tests/test_preview.ts
 */

import { GAP, MARGIN, PREVIEW_WIDTH, placePreview, previewSize } from "../frontend/src/preview.ts";
import type { Box } from "../frontend/src/preview.ts";

let pass = 0, fail = 0;
const check = (name: string, ok: unknown, detail = "") => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + name + (detail ? `  [${detail}]` : "")); };

// A seeded generator (mulberry32), so a run is the same every time.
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

const box = (left: number, top: number, width: number, height: number): Box => ({ left, top, right: left + width, bottom: top + height });
const overlaps = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
const rect = (p: { left: number; top: number }, s: { width: number; height: number }): Box => box(p.left, p.top, s.width, s.height);

// ---- the size
{
  const big = previewSize({ width: 1280, height: 800 });
  check("on a big window the preview is the full width", big.width === PREVIEW_WIDTH);
  check("and in the shape of a card", Math.abs(big.width / big.height - 488 / 680) < 1e-9);
  const short = previewSize({ width: 1280, height: 400 });
  check("on a short window it shrinks to fit the height", short.height <= 400 - 2 * MARGIN + 1e-9 && short.width < PREVIEW_WIDTH);
  check("and keeps the shape of a card", Math.abs(short.width / short.height - 488 / 680) < 1e-9);
  const narrow = previewSize({ width: 200, height: 800 });
  check("on a narrow window it shrinks to fit the width", narrow.width <= 200 - 2 * MARGIN + 1e-9);
  const tiny = previewSize({ width: 10, height: 10 });
  check("a window too small for any margin gives a preview of no size, not a negative one", tiny.width === 0 && tiny.height === 0);
}

const view = { width: 1280, height: 800 };
const size = previewSize(view);

// ---- the four places
{
  // A card in a hand along the bottom: the preview goes above it.
  const hand = box(600, 600, 120, 167);
  const above = placePreview(hand, size, view, "above");
  check("a card low in the window gets the preview above it", Math.abs(above.top - (hand.top - GAP - size.height)) < 1e-9, JSON.stringify(above));
  check("centered over the card", Math.abs(above.left + size.width / 2 - (hand.left + hand.right) / 2) < 1e-9);

  // A card at the top with 'above' preferred: no room above, so below.
  const high = box(600, 20, 120, 167);
  const below = placePreview(high, size, view, "above");
  check("with no room above, it goes below", Math.abs(below.top - (high.bottom + GAP)) < 1e-9, JSON.stringify(below));

  // A card on the left, side preferred: the right.
  const leftCard = box(100, 300, 80, 111);
  const right = placePreview(leftCard, size, view, "side");
  check("a card on the left gets the preview to its right", Math.abs(right.left - (leftCard.right + GAP)) < 1e-9, JSON.stringify(right));
  check("centered beside the card, as far as the window allows", Math.abs(right.top + size.height / 2 - (leftCard.top + leftCard.bottom) / 2) < 1e-9 || right.top === MARGIN || right.top + size.height === view.height - MARGIN);

  // A card on the right: the left.
  const rightCard = box(1150, 300, 80, 111);
  const left = placePreview(rightCard, size, view, "side");
  check("a card on the right gets the preview to its left", Math.abs(left.left - (rightCard.left - GAP - size.width)) < 1e-9, JSON.stringify(left));

  // Room both above and beside: the preference decides.
  const roomy = box(100, 500, 80, 111);
  const sideFirst = placePreview(roomy, size, view, "side");
  check("with room above and beside, 'side' puts it beside", Math.abs(sideFirst.left - (roomy.right + GAP)) < 1e-9, JSON.stringify(sideFirst));
  const aboveFirst = placePreview(roomy, size, view, "above");
  check("with room above and beside, 'above' puts it above", Math.abs(aboveFirst.top - (roomy.top - GAP - size.height)) < 1e-9, JSON.stringify(aboveFirst));

  // Side preferred but neither side has room (a wide card in a narrow window): above, then below.
  const narrowView = { width: 400, height: 800 };
  const narrowSize = previewSize(narrowView);
  const mid = box(100, 500, 200, 150);
  const fallback = placePreview(mid, narrowSize, narrowView, "side");
  check("with no room at either side, it goes above", Math.abs(fallback.top - (mid.top - GAP - narrowSize.height)) < 1e-9, JSON.stringify(fallback));
  const midHigh = box(100, 20, 200, 150);
  const fallbackBelow = placePreview(midHigh, narrowSize, narrowView, "side");
  check("and below if there is no room above either", Math.abs(fallbackBelow.top - (midHigh.bottom + GAP)) < 1e-9, JSON.stringify(fallbackBelow));

  // Nowhere to go: it covers the card, inside the window.
  const smallView = { width: 330, height: 440 };
  const smallSize = previewSize(smallView);
  const wholeWindow = box(0, 0, 330, 440);
  const cover = placePreview(wholeWindow, smallSize, smallView, "side");
  check("with nowhere to go it is centered in the window", Math.abs(cover.left + smallSize.width / 2 - 165) < 1e-9 && Math.abs(cover.top + smallSize.height / 2 - 220) < 1e-9, JSON.stringify(cover));
}

// ---- the window's edges
{
  const corner = box(0, 700, 120, 167);
  const p = placePreview(corner, size, view, "above");
  check("a card at the left edge keeps the preview off the edge", p.left >= MARGIN, String(p.left));
  const cornerR = box(1160, 700, 120, 167);
  const q = placePreview(cornerR, size, view, "above");
  check("a card at the right edge keeps the preview inside", q.left + size.width <= view.width - MARGIN + 1e-9, String(q.left));
  const topSide = box(100, 0, 80, 111);
  const r = placePreview(topSide, size, view, "side");
  check("a card at the top keeps a side preview inside", r.top >= MARGIN);
  const bottomSide = box(100, 700, 80, 111);
  const s = placePreview(bottomSide, size, view, "side");
  check("a card at the bottom keeps a side preview inside", s.top + size.height <= view.height - MARGIN + 1e-9);
}

// ---- any card anywhere: the preview is inside the window, and off the card whenever a place allows
{
  const rand = seeded(2024);
  let inside = true, clear = true, why = "", boxes = 0, constrained = 0;
  for (let i = 0; i < 20000; i++) {
    const v = { width: 600 + Math.floor(rand() * 1400), height: 500 + Math.floor(rand() * 700) };
    const sz = previewSize(v);
    const w = 40 + rand() * 120, h = w * 1.39;
    const a = box(rand() * (v.width - w), rand() * (v.height - h), w, h);
    const prefer = rand() < 0.5 ? "above" : "side";
    const p = placePreview(a, sz, v, prefer);
    const r = rect(p, sz);
    boxes++;
    const eps = 1e-6;
    if (r.left < MARGIN - eps || r.top < MARGIN - eps || r.right > v.width - MARGIN + eps || r.bottom > v.height - MARGIN + eps) { inside = false; why = `outside ${JSON.stringify({ v, a, p })}`; }
    const someRoom = a.top >= MARGIN + GAP + sz.height || a.bottom + GAP + sz.height <= v.height - MARGIN || a.right + GAP + sz.width <= v.width - MARGIN || a.left - GAP - sz.width >= MARGIN;
    if (someRoom) {
      constrained++;
      if (overlaps(r, a)) { clear = false; why = `covers the card ${JSON.stringify({ v, a, p, prefer })}`; }
    }
  }
  check("20000 random cards: the preview is always inside the window", inside, why);
  check("and off the card whenever there is room beside, above or below it", clear, why);
  check("most of those cases had room (the check means something)", constrained > boxes * 0.5, `${constrained} of ${boxes}`);
}

// ---- 'above' keeps the neighbors in reach: a hand card's preview never sits on the row of the hand
{
  const rand = seeded(7);
  let ok = true;
  for (let i = 0; i < 2000; i++) {
    const w = 80 + rand() * 40, h = w * 1.39;
    const a = box(rand() * (view.width - w), 560 + rand() * 20, w, h);
    const p = placePreview(a, size, view, "above");
    if (p.top + size.height > a.top) ok = false;
  }
  check("a preview above a hand card ends above the card", ok);
}

console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail === 0 ? 0 : 1);
