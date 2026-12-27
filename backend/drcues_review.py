"""Offline review gate for an authorized Dr. Cues rating export.

No network access, no provider contact, and no writes to player overrides.
The output is a proposed import for the existing Fargo refresh CLI.
"""
import argparse
import csv
import json
import re
from collections import Counter
from datetime import date, datetime, timezone
from pathlib import Path
from uuid import UUID

from name_cleaning import player_name_key


def _uuid(value):
    try:
        return str(UUID(str(value))).lower()
    except (ValueError, TypeError, AttributeError):
        return None


def _day(value):
    try:
        return date.fromisoformat(str(value)[:10])
    except ValueError:
        return None


def _digits(value):
    text = str(value).strip()
    return int(text) if re.fullmatch(r"[0-9]+", text) else None


def build_proposal(rows, mappings, players, limit=20, today=None):
    """Accept only reviewed, one-to-one numeric ID -> existing Fargo UUID matches."""
    if not 1 <= limit <= 20:
        raise ValueError("Batch limit must be 1 through 20")
    today = today or datetime.now(timezone.utc).date()
    if not isinstance(mappings, dict) or not isinstance(players, list):
        raise ValueError("Invalid crosswalk or player index")
    ids = Counter(str(row.get("provider_id", "")).strip() for row in rows)
    mapped_uuids = Counter(
        _uuid(entry.get("fargo_id")) for entry in mappings.values()
        if isinstance(entry, dict)
    )
    indexed_uuids = Counter(_uuid(p.get("fargo_id")) for p in players)
    indexed_names = Counter(player_name_key(p.get("name", "")) for p in players)
    by_uuid = {_uuid(p.get("fargo_id")): p for p in players}
    existing_numeric = {}
    for p in players:
        if p.get("fargo_numeric_id"):
            existing_numeric.setdefault(str(p["fargo_numeric_id"]), set()).add(_uuid(p.get("fargo_id")))
    proposals, held = [], []
    for row in rows:
        provider_id = str(row.get("provider_id", "")).strip()
        reason = None
        mapping = mappings.get(provider_id)
        if not re.fullmatch(r"[0-9]+", provider_id):
            reason = "invalid_provider_id"
        elif ids[provider_id] != 1:
            reason = "duplicate_provider_id"
        elif not isinstance(mapping, dict) or mapping.get("reviewed") is not True:
            reason = "crosswalk_not_reviewed"
        else:
            canonical_id = _uuid(mapping.get("fargo_id"))
            player = by_uuid.get(canonical_id)
            name = player_name_key(row.get("name", ""))
            state = str(row.get("state", "")).strip().upper()
            rating = _digits(row.get("rating"))
            robustness = _digits(row.get("robustness"))
            observed = _day(row.get("observed_at")) if re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", str(row.get("observed_at"))) else None
            previous_at = _day(player.get("fargo_updated_at")) if player else None
            previous_games = _digits(player.get("fargo_robustness")) if player else None
            if not canonical_id or mapped_uuids[canonical_id] != 1:
                reason = "conflicting_crosswalk"
            elif not player or indexed_uuids[canonical_id] != 1:
                reason = "missing_or_duplicate_local_uuid"
            elif (
                not name or name != player_name_key(mapping.get("name", ""))
                or name != player_name_key(player.get("name", ""))
                or indexed_names[name] != 1
                or not state or state != str(mapping.get("state", "")).strip().upper()
            ):
                reason = "identity_mismatch"
            elif (player.get("fargo_numeric_id") and str(player["fargo_numeric_id"]) != provider_id) or (existing_numeric.get(provider_id, {canonical_id}) != {canonical_id}):
                reason = "existing_numeric_id_conflict"
            elif rating is None or not 0 < rating < 1000 or robustness is None:
                reason = "invalid_rating_or_robustness"
            elif not observed or observed > today or (previous_at and observed <= previous_at):
                reason = "missing_future_or_stale_observation"
            elif previous_games is not None and robustness < previous_games:
                reason = "robustness_decreased_review"
            else:
                proposals.append({
                    "priority": previous_at or date.min,
                    "provider_id": provider_id,
                    "player": {
                        "name": player["name"],
                        "fargo_id": player["fargo_id"],
                        "fargo_numeric_id": provider_id,
                        "rating": rating,
                        "robustness": robustness,
                        "observed_at": observed.isoformat(),
                    },
                    "observed_at": observed.isoformat(),
                    "previous_rating": player.get("fargo"),
                    "previous_robustness": previous_games,
                })
        if reason:
            held.append({"provider_id": provider_id, "reason": reason})
    proposals.sort(key=lambda item: (item["priority"], item["player"]["name"].casefold()))
    for proposal in proposals:
        del proposal["priority"]
    selected = proposals[:limit]
    return {
        "mode": "offline-review-only",
        "source": "Dr. Cues",
        "selected": selected,
        "deferred": len(proposals) - len(selected),
        "held": held,
        "import_rows": [item["player"] for item in selected],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, required=True, help="Authorized local CSV")
    parser.add_argument("--crosswalk", type=Path, required=True, help="Reviewed ID mappings JSON")
    parser.add_argument("--players", type=Path, required=True, help="Existing players-index.json")
    parser.add_argument("--output", type=Path, required=True, help="New review report; never overwrite")
    parser.add_argument("--limit", type=int, default=20)
    args = parser.parse_args()
    with args.input.open(encoding="utf-8-sig", newline="") as source:
        rows = list(csv.DictReader(source))
    mappings = json.loads(args.crosswalk.read_text(encoding="utf-8"))
    index = json.loads(args.players.read_text(encoding="utf-8"))
    report = build_proposal(rows, mappings, index["players"], args.limit)
    with args.output.open("x", encoding="utf-8") as output:
        json.dump(report, output, indent=2)
        output.write("\n")
    print(f"{len(report['selected'])} proposals; {len(report['held'])} held; "
          f"{report['deferred']} deferred. No ratings changed.")


if __name__ == "__main__":
    main()
