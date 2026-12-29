import type { ReactNode } from "react";
import type { CardFace } from "./api";
import { useFace } from "./flipStore";
import "./flip.css";

// A card that turns over. A card with a back is drawn with both sides, one behind the other, and flipping turns the
// pair, so the back is already loaded when it comes into view. Any other card is drawn as it is. `children` draws
// one side. The side showing is the page's own (flipStore.ts), unless `face` says otherwise, as Arena does with the
// cards of its game. It is made of spans, so it can sit inside a button.
export default function FlipCard({ name, hasBack, face: given, children }: { name: string; hasBack: boolean | undefined; face?: CardFace; children: (face: CardFace) => ReactNode }) {
  const stored = useFace(name);
  const face = given ?? stored;
  if (!hasBack) return <>{children("front")}</>;
  return (
    <span className="flip-card">
      {/* Keyed by name: a place that moves on to another card shows it as it is, without turning. */}
      <span key={name} className="flip-card-turn" data-face={face}>
        <span className="flip-card-front" aria-hidden={face !== "front"}>
          {children("front")}
        </span>
        <span className="flip-card-back" aria-hidden={face !== "back"}>
          {children("back")}
        </span>
      </span>
    </span>
  );
}
