import sys
from datetime import date
from pathlib import Path
from uuid import UUID

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from drcues_review import build_proposal


TODAY = date(2026, 12, 26)
UUID1 = str(UUID(int=1))
ROW = {"provider_id": "12345", "name": "Test Player", "state": "WA",
       "rating": "501", "robustness": "1000", "observed_at": "2026-12-26"}
PLAYER = {"name": "Test Player", "fargo_id": UUID1, "fargo": 499,
          "fargo_robustness": "980", "fargo_updated_at": "2026-09-28"}
MAP = {"12345": {"reviewed": True, "name": "Test Player", "state": "WA",
                 "fargo_id": UUID1}}


def proposal(rows=None, mappings=None, players=None, limit=20):
    return build_proposal(rows if rows is not None else [ROW],
                          mappings if mappings is not None else MAP,
                          players if players is not None else [PLAYER],
                          limit=limit, today=TODAY)


def test_numeric_id_never_replaces_uuid():
    result = proposal()
    assert result["import_rows"] == [
        {"name": "Test Player", "fargo_id": UUID1, "fargo_numeric_id": "12345", "rating": 501, "robustness": 1000, "observed_at": "2026-12-26"}
    ]
    assert result["selected"][0]["previous_rating"] == 499
    assert result["selected"][0]["observed_at"] == "2026-12-26"
    assert PLAYER["fargo"] == 499


@pytest.mark.parametrize("row,reason", [
    ({"provider_id": "98765"}, "crosswalk_not_reviewed"),
    ({"state": "OK"}, "identity_mismatch"),
    ({"name": "Different Player"}, "identity_mismatch"),
    ({"rating": "501.5"}, "invalid_rating_or_robustness"),
    ({"robustness": "-1"}, "invalid_rating_or_robustness"),
    ({"robustness": "979"}, "robustness_decreased_review"),
    ({"observed_at": "2026-09-28"}, "missing_future_or_stale_observation"),
    ({"observed_at": "2026-12-27"}, "missing_future_or_stale_observation"),
])
def test_holds_bad_rows(row, reason):
    result = proposal(rows=[{**ROW, **row}])
    assert result["import_rows"] == []
    assert result["held"][0]["reason"] == reason


def test_duplicate_provider_rows_held():
    result = proposal(rows=[ROW, {**ROW, "rating": "600"}])
    assert not result["selected"]
    assert all(item["reason"] == "duplicate_provider_id" for item in result["held"])


def test_two_provider_ids_cannot_map_same_uuid():
    result = proposal(mappings={**MAP, "98765": MAP["12345"]})
    assert result["held"][0]["reason"] == "conflicting_crosswalk"


def test_local_uuid_or_name_ambiguity():
    assert proposal(players=[PLAYER, dict(PLAYER)])["held"][0]["reason"] == "missing_or_duplicate_local_uuid"
    assert proposal(players=[PLAYER, {**PLAYER, "fargo_id": str(UUID(int=2))}])["held"][0]["reason"] == "identity_mismatch"


def test_unreviewed_crosswalk_cannot_pass():
    assert not proposal(mappings={"12345": {**MAP["12345"], "reviewed": False}})["selected"]


def test_max_twenty_oldest_first():
    rows, mappings, players = [], {}, []
    for i in range(1, 23):
        name, uid = f"Player {i:02}", str(UUID(int=i))
        rows.append({**ROW, "provider_id": str(i), "name": name})
        mappings[str(i)] = {"reviewed": True, "name": name, "state": "WA", "fargo_id": uid}
        players.append({**PLAYER, "name": name, "fargo_id": uid, "fargo_updated_at": f"2026-09-{i:02}"})
    result = proposal(rows, mappings, players)
    assert len(result["selected"]) == 20 and result["deferred"] == 2
    assert result["selected"][0]["player"]["name"] == "Player 01"
    assert result["selected"][-1]["player"]["name"] == "Player 20"
    with pytest.raises(ValueError):
        proposal(rows, mappings, players, limit=21)


def test_reviewed_export_preserves_observed_day_and_prevents_regression(tmp_path):
    import json
    from fargo_refresh import refresh_fargo_overrides
    overrides = tmp_path / "overrides.json"
    selected = proposal()["import_rows"]
    assert refresh_fargo_overrides(json.dumps(selected), "json", ["Test Player"],
                                  overrides_path=overrides)["matched_count"] == 1
    stored = json.loads(overrides.read_text(encoding="utf-8"))["players"]["Test Player"]
    assert stored["fargo_updated_at"] == "2026-12-26"
    assert stored["fargo_id"] == UUID1
    older = [{**selected[0], "observed_at": "2026-12-25", "rating": 450}]
    assert refresh_fargo_overrides(json.dumps(older), "json", ["Test Player"],
                                  overrides_path=overrides)["matched_count"] == 0
    assert json.loads(overrides.read_text(encoding="utf-8"))["players"]["Test Player"]["fargo"] == 501
