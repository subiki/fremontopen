"""Suggest reviewed-crosswalk candidates from authorized offline player lookups."""
from collections import defaultdict, Counter
from name_cleaning import player_name_key
from drcues_review import _uuid, _digits


def suggest_crosswalk(rows, players):
    """Prefer exactly one WA candidate for duplicate exact names, never auto-approve."""
    by_name = defaultdict(list)
    for row in rows:
        name = player_name_key(row.get("name", ""))
        if name and _digits(row.get("provider_id")):
            by_name[name].append(row)
    local_names = Counter(player_name_key(p.get("name", "")) for p in players)
    local_uuids = Counter(_uuid(p.get("fargo_id")) for p in players)
    numeric_ids = Counter(str(row.get("provider_id", "")).strip() for row in rows)
    existing_ids = defaultdict(set)
    for p in players:
        if p.get("fargo_numeric_id"):
            existing_ids[str(p["fargo_numeric_id"])].add(p.get("name"))
    suggestions, held = [], []
    for p in players:
        name = player_name_key(p.get("name", ""))
        id_ = _uuid(p.get("fargo_id"))
        candidates = by_name.get(name, [])
        if not candidates:
            continue
        if local_names[name] != 1 or not id_ or local_uuids[id_] != 1:
            held.append({"name": p["name"], "reason": "local_identity_unresolved"})
            continue
        wa = [r for r in candidates if str(r.get("state", "")).strip().upper() in ("WA", "WASHINGTON")]
        if len(candidates) == 1:
            chosen, reason = candidates[0], "unique_exact_name"
        elif len(wa) == 1:
            chosen, reason = wa[0], "unique_washington_candidate"
        else:
            held.append({"name": p["name"], "reason": "multiple_or_no_washington_candidates"})
            continue
        numeric = str(chosen["provider_id"]).strip()
        if numeric_ids[numeric] != 1 or (
            p.get("fargo_numeric_id") and str(p["fargo_numeric_id"]) != numeric
        ) or (existing_ids.get(numeric, {p["name"]}) != {p["name"]}):
            held.append({"name": p["name"], "reason": "numeric_id_conflict"})
            continue
        suggestions.append({"provider_id": numeric, "name": p["name"],
                            "state": chosen.get("state", ""), "fargo_id": p["fargo_id"],
                            "reviewed": False, "reason": reason})
    return {"suggestions": suggestions, "held": held}

def main():
    import argparse
    import csv
    import json
    from pathlib import Path
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--players", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    with args.input.open(encoding="utf-8-sig", newline="") as source:
        rows = list(csv.DictReader(source))
    index = json.loads(args.players.read_text(encoding="utf-8"))
    report = suggest_crosswalk(rows, index["players"])
    with args.output.open("x", encoding="utf-8") as target:
        json.dump(report, target, indent=2)
        target.write("\n")
    print(f"{len(report['suggestions'])} candidates; {len(report['held'])} conflicts. Review before use.")


if __name__ == "__main__":
    main()
