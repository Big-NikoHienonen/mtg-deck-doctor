"""Tests for what the card cache records about mana production and about cards with a back, and how entries
cached before those were recorded are completed. Scryfall is stubbed, so no network. Run with

    uv run python tests/test_card_cache.py
"""

import json
import tempfile
from pathlib import Path

import mtg_deck_doctor.card_cache as C

C.CACHE_PATH = Path(tempfile.mkdtemp()) / "card_cache.json"
results: list[bool] = []


def check(name: str, ok: object, detail: str = "") -> None:
    results.append(bool(ok))
    print(("PASS " if ok else "FAIL ") + name + (f"  [{detail}]" if detail else ""))


# --- what a card can tap for ---------------------------------------------------------------------------

check("a basic land taps for its color", C._info_from_card({"produced_mana": ["G"]})["producedMana"] == ["G"])
check("a dual land taps for both, sorted", C._info_from_card({"produced_mana": ["U", "B"]})["producedMana"] == ["B", "U"])
check("a card that makes no mana has an empty list, not a missing key", C._info_from_card({"name": "Lightning Bolt"})["producedMana"] == [])
check(
    "a double-faced card's faces are combined",
    C._info_from_card({"card_faces": [{"produced_mana": ["W"]}, {"produced_mana": ["B", "W"]}]})["producedMana"] == ["B", "W"],
)
check("colorless is recorded as C", C._info_from_card({"produced_mana": ["C"]})["producedMana"] == ["C"])


# --- entries cached before it was recorded -------------------------------------------------------------


def entry(name: str, **extra) -> dict:
    info = {"id": name.lower(), "name": name, "typeLine": "Land", "priceUsd": None, "legality": "legal", "oracleText": None, "colorIdentity": [], **extra}
    return {"info": info, "fetchedAt": 1}


C.CACHE_PATH.write_text(
    json.dumps(
        {
            "Fresh": entry("Fresh", producedMana=["G"]),
            "Stale": entry("Stale"),  # Current in every other way, but cached before producedMana.
            "Ancient": {"info": {"id": "x", "name": "Ancient"}, "fetchedAt": 1},  # Missing a required field.
        }
    )
)

asked: list[list[str]] = []
answer = {"found": {}, "not_found": [], "unmatched": [], "failed": []}


def fake_collection(names: list[str]):
    asked.append(list(names))
    return (
        {n: C._info_from_card({"id": n.lower(), "name": n, "color_identity": [], "produced_mana": ["R"]}) for n in names if n not in answer["failed"] and n not in answer["not_found"]},
        [n for n in names if n in answer["not_found"]],
        [],
        [n for n in names if n in answer["failed"]],
    )


C._fetch_collection = fake_collection

first = C.get_card_info_batch(["Fresh", "Stale", "Ancient"])
check("a batch asks Scryfall again for a cached card that lacks producedMana, and for a stale one, not for a complete one", asked == [["Stale", "Ancient"]], str(asked))
check("...and every card comes back with producedMana", all("producedMana" in first["info"][n] for n in ("Fresh", "Stale", "Ancient")), str(first["info"]))
check("...and what it learned is cached", "producedMana" in json.loads(C.CACHE_PATH.read_text())["Stale"]["info"])
asked.clear()
C.get_card_info_batch(["Fresh", "Stale", "Ancient"])
check("a second batch asks for nothing", asked == [])

# Scryfall can't be reached: the old entry is still served, since it is good for everything else.
C.CACHE_PATH.write_text(json.dumps({"Stale": entry("Stale"), "Ancient": {"info": {"id": "x", "name": "Ancient"}, "fetchedAt": 1}}))
answer.update(failed=["Stale", "Ancient"], not_found=[])
down = C.get_card_info_batch(["Stale", "Ancient"])
check("when Scryfall can't be reached, the entry without producedMana is still served", "Stale" in down["info"] and "producedMana" not in down["info"]["Stale"])
check("...an entry that is unusable is reported as failed, not served", "Ancient" not in down["info"] and down["failed"] == ["Ancient"], str(down))
check("...and nothing is reported as a wrong name", down["not_found"] == [])

# Scryfall no longer has a card we already know: it is not a typo.
answer.update(failed=[], not_found=["Stale"])
gone = C.get_card_info_batch(["Stale"])
check("a cached card Scryfall says it doesn't have is served and not reported as a wrong name", "Stale" in gone["info"] and gone["not_found"] == [], str(gone))

# A name nobody has cached that Scryfall doesn't have is still a wrong name.
answer.update(failed=[], not_found=["Typo Card"])
typo = C.get_card_info_batch(["Typo Card"])
check("a name that was never cached and isn't a card is still reported as one", typo["not_found"] == ["Typo Card"] and "Typo Card" not in typo["info"], str(typo))

# A refresh still replaces everything.
C.CACHE_PATH.write_text(json.dumps({"Fresh": entry("Fresh", producedMana=["G"])}))
asked.clear()
answer.update(failed=[], not_found=[])
C.get_card_info_batch(["Fresh"], refresh=True)
check("a refresh asks for a card that is complete", asked == [["Fresh"]])

# --- cards with a back ---------------------------------------------------------------------------------

art = {"image_uris": {"normal": "x"}}
check("a transforming card has a back", C._info_from_card({"layout": "transform", "card_faces": [art, art]})["hasBack"] is True)
check("a split or adventure card has one picture, so no back", C._info_from_card({"image_uris": {}, "card_faces": [{"name": "Fire"}, {"name": "Ice"}]})["hasBack"] is False)
check("an ordinary card has no back", C._info_from_card({"image_uris": {}})["hasBack"] is False)
check("a card listed with one face has no back", C._info_from_card({"card_faces": [art]})["hasBack"] is False)
check("only a modal double-faced card can be played from either side", [C._info_from_card({"layout": l, "card_faces": [art, art]})["modal"] for l in ("modal_dfc", "transform", "split", "adventure")] == [True, False, False, False])


def old(name: str, type_line: str, **extra) -> dict:
    return entry(name, producedMana=[], typeLine=type_line, **extra)


def cache_old() -> None:
    C.CACHE_PATH.write_text(
        json.dumps(
            {
                "Two Halves": old("Two Halves", "Creature // Creature"),
                "Known": old("Known", "Creature // Creature", hasBack=True, modal=True),
                "Half Done": old("Half Done", "Creature // Creature", hasBack=True),
                "Plain": old("Plain", "Creature - Dragon"),
            }
        )
    )


cache_old()
asked.clear()
answer.update(failed=[], not_found=[])
batch = C.get_card_info_batch(["Two Halves", "Half Done", "Known", "Plain"])
check("a batch asks again only for a two-part card cached before hasBack or modal", asked == [["Two Halves", "Half Done"]], str(asked))
check("...which comes back with them, and what was known stays", batch["info"]["Two Halves"]["hasBack"] is False and batch["info"]["Half Done"]["modal"] is False and batch["info"]["Known"]["modal"] is True, str(batch["info"]))
check("...and a card that can't have a back is served as it was", "hasBack" not in batch["info"]["Plain"])

cache_old()
answer.update(failed=["Two Halves"])
down = C.get_card_info_batch(["Two Halves"])
check("when Scryfall can't be reached, the entry without hasBack is still served", "Two Halves" in down["info"] and down["failed"] == [] and down["not_found"] == [], str(down))

# One card at a time, as the search page asks.
cache_old()
single: list[str] = []


def fake_named(name: str) -> dict:
    single.append(name)
    return C._info_from_card({"id": "new", "name": name, "type_line": "Creature // Creature", "color_identity": [], "card_faces": [art, art]})


C._fetch_from_scryfall = fake_named
check("a single lookup completes a two-part card cached before hasBack", C.get_card_info("Two Halves")["hasBack"] is True and single == ["Two Halves"], str(single))
single.clear()
C.get_card_info("Two Halves")
C.get_card_info("Known")
C.get_card_info("Plain")
check("...and asks for nothing that is complete or can't have a back", single == [], str(single))


def unreachable(name: str) -> dict:
    raise C.httpx.ConnectError("down")


cache_old()
C._fetch_from_scryfall = unreachable
check("a single lookup serves the old entry when Scryfall can't be reached", C.get_card_info("Two Halves")["id"] == "two halves")

print(f"\n{sum(results)}/{len(results)} passed")
raise SystemExit(0 if all(results) else 1)
