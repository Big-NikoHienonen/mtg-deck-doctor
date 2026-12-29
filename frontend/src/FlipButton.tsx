import type { CSSProperties } from "react";
import type { CardFace } from "./api";
import { flip, useFace } from "./flipStore";
import "./flip.css";

// Turns a double-faced card over. Show it only for a card that has a back (CardInfo.hasBack). It is often inside
// something clickable, such as a card tile, so the click stays here. It turns the page's card (flipStore.ts) unless
// `face` and `onFlip` hand it another, as Arena does.
export default function FlipButton({ name, className, style, label, face: given, onFlip }: { name: string; className: string; style?: CSSProperties; label?: string; face?: CardFace; onFlip?: () => void }) {
  const stored = useFace(name);
  const face = given ?? stored;
  return (
    <button
      type="button"
      className={className}
      style={style}
      aria-label={`Flip ${name}`}
      aria-pressed={face === "back"}
      title={face === "back" ? "Show the front" : "Show the back"}
      onClick={(e) => {
        e.stopPropagation();
        if (onFlip) onFlip();
        else flip(name);
      }}
    >
      <svg className="flip-icon" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M20 11a8 8 0 0 0-14.3-4M4 13a8 8 0 0 0 14.3 4" />
        <path d="M5.2 2.8v4.6h4.6M18.8 21.2v-4.6h-4.6" />
      </svg>
      {label && <span>{label}</span>}
    </button>
  );
}
