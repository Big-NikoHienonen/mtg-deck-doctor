import { useSyncExternalStore } from "react";
import type { CardFace } from "./api";

// Which double-faced cards are showing their back, by name. The whole page shares it, so a card turned over in one
// place (a tile, the preview beside the list, its window) is turned over in all of them. Nothing is saved.

const flipped = new Set<string>();
const listeners = new Set<() => void>();

export function flip(name: string) {
  if (!flipped.delete(name)) flipped.add(name);
  listeners.forEach((l) => l());
}

export function useFace(name: string | null | undefined): CardFace {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => (name && flipped.has(name) ? "back" : "front"),
  );
}
