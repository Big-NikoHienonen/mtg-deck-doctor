import type { DeckRow, DeckStats as Stats } from "./deckListModel";
import { checkSources, needsOf, type SourceCheck } from "./karsten";
import ManaCost from "./ManaCost";
import { manaBalance, type ManaBalance } from "./manaBalance";

const COLOR_NAMES: Record<string, string> = { W: "White", U: "Blue", B: "Black", R: "Red", G: "Green", C: "Colorless" };

const round = (n: number) => (Math.round(n * 100) / 100).toString();
const percent = (share: number) => `${Math.round(share * 100)}%`;
// Sources come in quarters and thirds (a rock is three quarters of one), so show one decimal when it isn't whole.
const sourceCount = (n: number) => (Number.isInteger(n) ? String(n) : (Math.round(n * 10) / 10).toString());
const plural = (n: number, one: string, many: string) => `${sourceCount(n)} ${n === 1 ? one : many}`;

// Under the list: the mana curve, the averages, how the colored symbols in the costs split, how that split
// compares with the cards that make each color, and how many sources each color needs. `rows` and `identity` (the
// commander's colors) are for the last two.
export default function DeckStats({ stats, rows, identity }: { stats: Stats; rows: DeckRow[]; identity: string[] }) {
  const tallest = Math.max(1, ...stats.curve.map((c) => c.permanents + c.spells));
  const balance = manaBalance(stats.colors, rows, identity);
  const needs = needsOf(rows);
  const checks = checkSources(balance.colors, needs);
  const deckSize = rows.reduce((n, r) => n + r.count, 0);
  return (
    <section className="dv-stats" aria-label="Manalytics">
      <h2>Manalytics</h2>
      <h3>Mana curve</h3>
      <div className="dv-stats-row">
        <div className="dv-curve">
          <div className="dv-curve-bars">
            {stats.curve.map((c) => (
              <div key={c.manaValue} className="dv-curve-col" title={`${c.permanents} permanents, ${c.spells} spells at mana value ${c.manaValue}${c.manaValue === 7 ? "+" : ""}`}>
                <div className="dv-bar-spells" style={{ height: `${(c.spells / tallest) * 100}%` }} />
                <div className="dv-bar-permanents" style={{ height: `${(c.permanents / tallest) * 100}%` }} />
              </div>
            ))}
          </div>
          <div className="dv-curve-axis">
            {stats.curve.map((c) => (
              <span key={c.manaValue}>{c.manaValue === 7 ? "7+" : c.manaValue}</span>
            ))}
          </div>
          <div className="dv-legend">
            <span>
              <i style={{ background: "var(--accent)" }} />
              Permanents
            </span>
            <span>
              <i style={{ background: "var(--dv-spells)" }} />
              Spells
            </span>
          </div>
        </div>
        <p className="dv-averages">
          The average mana value of your main deck is <strong>{stats.average.withLands.toFixed(2)}</strong> with lands and <strong>{stats.average.withoutLands.toFixed(2)}</strong> without lands. The median mana value is <strong>{round(stats.median.withLands)}</strong> with lands and{" "}
          <strong>{round(stats.median.withoutLands)}</strong> without lands. The deck's total mana value is <strong>{stats.totalManaValue}</strong>.
          {stats.unknown > 0 && ` ${stats.unknown} ${stats.unknown === 1 ? "card has" : "cards have"} no mana value yet and ${stats.unknown === 1 ? "is" : "are"} left out.`}
        </p>
      </div>
      <div className="dv-block">
        <h3>Colored symbols</h3>
        <div className="dv-colors">
          {stats.colors.map((c) => (
            <div key={c.color} data-zero={c.symbols === 0} title={`${COLOR_NAMES[c.color]}: ${c.symbols} symbols`}>
              <i className={`ms ms-${c.color.toLowerCase()} ms-cost ms-shadow`} aria-hidden />
              <div className="dv-share">{Math.round(c.share * 100)}%</div>
              <div className="dv-symbols">
                {c.symbols} {c.symbols === 1 ? "symbol" : "symbols"}
              </div>
            </div>
          ))}
        </div>
      </div>
      {balance.colors.length > 0 && <SymbolsAndSources balance={balance} />}
      {balance.colors.length > 0 && <SourcesNeeded checks={checks} unknownMana={balance.unknown} unknownCosts={needs.unknown} deckSize={deckSize} />}
    </section>
  );
}

// How the colored symbols in the costs split between the colors, next to how the cards that make each color
// split. Where a color's sources are a smaller part of the mana than its symbols are of the costs, it is short.
function SymbolsAndSources({ balance }: { balance: ManaBalance }) {
  const complete = balance.unknown === 0;
  // The longest bar fills its track, so the differences are easy to see; the numbers beside the bars are the real shares.
  const scale = Math.max(0.01, ...balance.colors.flatMap((c) => [c.symbolShare, c.sourceShare]));
  const wide = (share: number) => `${(share / scale) * 100}%`;
  const problems = balance.colors.filter((c) => c.verdict !== "ok");

  return (
    <div className="dv-block dv-balance">
      <h3>Symbols and sources</h3>
      <div className="dv-balance-note" role="status">
        {!complete ? (
          <p>Mana production isn't known for {plural(balance.unknown, "card", "cards")} yet, so the sources are incomplete.</p>
        ) : problems.length > 0 ? (
          problems.map((c) =>
            c.verdict === "none" ? (
              <p key={c.color}>
                No <strong>{COLOR_NAMES[c.color]}</strong> sources, but {plural(c.symbols, "symbol needs", "symbols need")} it.
              </p>
            ) : (
              <p key={c.color}>
                Short on <strong>{COLOR_NAMES[c.color]}</strong>: {percent(c.symbolShare)} of your symbols but {percent(c.sourceShare)} of your sources.
              </p>
            ),
          )
        ) : balance.totalSymbols > 0 ? (
          <p>Your sources split the way your symbols do.</p>
        ) : null}
      </div>

      <div className="dv-bal">
        {balance.colors.map((c) => (
          <div
            key={c.color}
            className="dv-bal-row"
            data-verdict={complete ? c.verdict : "ok"}
            role="group"
            aria-label={`${COLOR_NAMES[c.color]}: ${plural(c.symbols, "symbol", "symbols")}, ${plural(c.sources, "source", "sources")}`}
          >
            <i className={`ms ms-${c.color.toLowerCase()} ms-cost ms-shadow`} aria-hidden />
            <div className="dv-bal-bars">
              <div className="dv-bal-bar" title={`${COLOR_NAMES[c.color]}: ${plural(c.symbols, "symbol", "symbols")} in costs, ${percent(c.symbolShare)} of the colored symbols`}>
                <span>Symbols</span>
                <div className="dv-bal-track">
                  <div className="dv-bal-fill dv-bal-symbols" style={{ width: wide(c.symbolShare) }} />
                </div>
                <span className="dv-bal-n">
                  {percent(c.symbolShare)} · {c.symbols}
                </span>
              </div>
              <div className="dv-bal-bar" title={`${COLOR_NAMES[c.color]}: ${plural(c.sources, "source", "sources")}, ${plural(c.lands, "land", "lands")} and ${c.other} other`}>
                <span>Sources</span>
                <div className="dv-bal-track">
                  <div className="dv-bal-fill dv-bal-lands" style={{ width: wide(c.landShare) }} />
                  <div className="dv-bal-fill dv-bal-other" style={{ width: wide(c.otherShare) }} />
                </div>
                <span className="dv-bal-n">
                  {percent(c.sourceShare)} · {sourceCount(c.sources)}
                </span>
              </div>
            </div>
            <span className="dv-bal-flag">{complete ? (c.verdict === "none" ? "No sources" : c.verdict === "short" ? "Short" : "") : ""}</span>
          </div>
        ))}
      </div>

      <div className="dv-legend">
        <span>
          <i style={{ background: "var(--accent)" }} />
          Symbols in costs
        </span>
        <span>
          <i style={{ background: "var(--accent-gold)" }} />
          Lands
        </span>
        <span>
          <i style={{ background: "color-mix(in srgb, var(--accent-gold) 45%, transparent)" }} />
          Other sources
        </span>
      </div>
      <p className="dv-balance-foot">
        Each bar shows the color's share, then how many. A source is a land, or a rock or creature, that makes the color, counted by copy and limited to your commander's colors. A land counts as 1, a mana rock as ¾ and a mana creature as ½, and a fetch land counts for the colors it can fetch. A card that makes two colors counts for both.
        {balance.colorlessSources > 0 && ` ${plural(balance.colorlessSources, "card makes", "cards make")} colorless mana.`} Cards that make Treasures aren't counted, as a Treasure is mana once.
      </p>
    </div>
  );
}

// How many sources of each color the deck's spells ask for, by Karsten's tables for a 99-card deck, set against
// the sources it has. The target is the most demanding spell of the color, so it is a ceiling most decks sit under:
// "covers" says how many of the color's spells the sources are enough for.
function SourcesNeeded({ checks, unknownMana, unknownCosts, deckSize }: { checks: SourceCheck[]; unknownMana: number; unknownCosts: number; deckSize: number }) {
  const complete = unknownMana === 0 && unknownCosts === 0;
  // The bar runs to the larger of what you have and what is asked for, so a tick for the target is always on it.
  const scale = Math.max(1, ...checks.flatMap((c) => [c.have, c.target]));
  const wide = (n: number) => `${(n / scale) * 100}%`;
  const short = checks.filter((c) => c.verdict === "short");

  return (
    <div className="dv-block dv-balance dv-need">
      <h3>Sources needed</h3>
      <div className="dv-balance-note" role="status">
        {deckSize < 100 && (
          <p>
            Your deck has {plural(deckSize, "card", "cards")} so far. The targets are for a full deck of 100, so a smaller one will look short.
          </p>
        )}
        {!complete ? (
          <p>
            {unknownCosts > 0 && `The cost isn't known yet for ${plural(unknownCosts, "card", "cards")}. `}
            {unknownMana > 0 && `Mana production isn't known yet for ${plural(unknownMana, "card", "cards")}. `}
            The numbers below are incomplete.
          </p>
        ) : short.length > 0 ? (
          short.map((c) => (
            <p key={c.color}>
              Short on <strong>{COLOR_NAMES[c.color]}</strong>: {sourceCount(c.have)} sources, and {c.hardest!.name} asks for {c.target}. {c.covered} of your {c.cards} {COLOR_NAMES[c.color].toLowerCase()} {c.cards === 1 ? "card is" : "cards are"} covered.
            </p>
          ))
        ) : checks.some((c) => c.verdict === "enough") ? (
          <p>Every color has enough sources for every one of its spells.</p>
        ) : null}
      </div>

      <div className="dv-bal">
        {checks.map((c) => (
          <div key={c.color} className="dv-need-row" data-verdict={complete ? c.verdict : "unused"}>
            <i className={`ms ms-${c.color.toLowerCase()} ms-cost ms-shadow`} aria-hidden />
            <div className="dv-need-main">
              {c.verdict === "unused" ? (
                <div className="dv-need-line">
                  {COLOR_NAMES[c.color]}: no spell has a {COLOR_NAMES[c.color].toLowerCase()} symbol. {plural(c.have, "source", "sources")}.
                </div>
              ) : (
                <>
                  <div className="dv-need-track" role="img" aria-label={`${COLOR_NAMES[c.color]}: ${plural(c.have, "source", "sources")} of ${c.target} needed`}>
                    <div className="dv-bal-fill dv-bal-lands" style={{ width: wide(c.have) }} />
                    <div className="dv-need-tick" style={{ left: wide(c.target) }} />
                  </div>
                  <div className="dv-need-line">
                    <strong>{sourceCount(c.have)}</strong> of {c.target} · covers {c.covered} of {c.cards}
                    {c.hardest && (
                      <span className="dv-need-hardest">
                        {" "}
                        · hardest: {c.hardest.name} <ManaCost cost={c.hardest.cost} />
                      </span>
                    )}
                  </div>
                  {c.behind.length > 0 && (
                    <details className="dv-need-more">
                      <summary>{plural(c.behind.reduce((n, x) => n + x.copies, 0), "card needs", "cards need")} more than you have</summary>
                      <ul>
                        {c.behind.map((x) => (
                          <li key={x.name}>
                            <span>
                              {x.copies > 1 && `${x.copies}× `}
                              {x.name}
                            </span>
                            <ManaCost cost={x.cost} />
                            <span className="dv-need-n">needs {x.sources}</span>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </>
              )}
            </div>
            <span className="dv-bal-flag">{complete && c.verdict === "short" ? `${c.cards - c.covered} ${c.cards - c.covered === 1 ? "card" : "cards"} short` : ""}</span>
          </div>
        ))}
      </div>

      <div className="dv-legend">
        <span>
          <i style={{ background: "var(--accent-gold)" }} />
          Your sources
        </span>
        <span>
          <i style={{ background: "var(--text)", width: 3, borderRadius: 0 }} />
          Needed for the hardest spell
        </span>
      </div>
      <p className="dv-balance-foot">
        From Frank Karsten's 2022 tables for a 99-card deck: the sources a color needs to cast a spell on curve about nine games in ten, with the free first mulligan and draw. A card with two colors needs one more of each. Hybrid and Phyrexian symbols aren't counted, and a card that costs more than the tables list is held to the largest cost they list. The target is set by the hardest spell, so most decks settle a few under it: "covers" shows how many of the color's spells that leaves out.
      </p>
    </div>
  );
}
