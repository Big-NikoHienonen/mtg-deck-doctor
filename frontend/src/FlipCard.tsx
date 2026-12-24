import type { ReactNode } from "react";
import type { CardFace } from "./api";
import { useFace } from "./flipStore";
import "./flip.css";

// A card that turns over. A card with a back is drawn with both sides, one behind the other, and flipping turns the
// pair, so the back is already loaded when it comes into view. Any other card is drawn as it is. `children` draws
// one side.
export default function FlipCard({ name, hasBack, children }: { name: string; hasBack: boolean | undefined; children: (face: CardFace) => ReactNode }) {
  const face = useFace(name);
  if (!hasBack) return <>{children("front")}</>;
  return (
    <div className="flip-card">
      {/* Keyed by name: a place that moves on to another card shows it as it is, without turning. */}
      <div key={name} className="flip-card-turn" data-face={face}>
        <div className="flip-card-front" aria-hidden={face !== "front"}>
          {children("front")}
        </div>
        <div className="flip-card-back" aria-hidden={face !== "back"}>
          {children("back")}
        </div>
      </div>
    </div>
  );
}
