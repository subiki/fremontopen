import sys
from pathlib import Path
from uuid import UUID
from datetime import date

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from drcues_crosswalk import suggest_crosswalk
from drcues_review import build_proposal
from fargo_refresh import refresh_fargo_overrides
from player_overrides import apply_player_overrides, load_player_overrides
import json


def test_wa_preference_is_reviewable_and_preserves_uuid(tmp_path):
    uid = str(UUID(int=101))
    p = {"name": "Player One", "fargo_id": uid, "fargo": 505, "fargo_robustness": "2200"}
    rows = [
        {"provider_id": "123", "name": "Player One", "state": "OK", "rating": "600", "robustness": "60", "observed_at": "2026-12-26"},
        {"provider_id": "456", "name": "Player One", "state": "WA", "rating": "510", "robustness": "2230", "observed_at": "2026-12-26"}
    ]
    report = suggest_crosswalk(rows, [p])
    s, = report["suggestions"]
    assert s["provider_id"] == "456" and s["reviewed"] is False
    assert s["fargo_id"] == uid
    selected = build_proposal(rows, {"456": {**s, "reviewed": True}}, [p], today=date(2026,12,26))
    assert selected["import_rows"][0]["fargo_numeric_id"] == "456"
    assert selected["import_rows"][0]["fargo_id"] == uid
    out = tmp_path / "overrides.json"
    assert refresh_fargo_overrides(json.dumps(selected["import_rows"]), "json", [p["name"]], overrides_path=out)["matched_count"] == 1
    loaded = apply_player_overrides(dict(p), load_player_overrides(out))
    assert loaded["fargo_id"] == uid and loaded["fargo_numeric_id"] == "456"
    assert loaded["fargo"] == 510
    conflicting = [{**selected["import_rows"][0], "fargo_numeric_id": "999"}]
    assert refresh_fargo_overrides(json.dumps(conflicting), "json", [p["name"]], overrides_path=out)["matched_count"] == 0


def test_no_guess_when_two_wa_or_duplicate_local():
    p = {"name":"Player One","fargo_id":str(UUID(int=101))}
    rows = [{"provider_id":str(i),"name":p["name"],"state":"WA"} for i in [1,2]]
    assert not suggest_crosswalk(rows,[p])["suggestions"]
    assert not suggest_crosswalk(rows[:1],[p,p])["suggestions"]


def test_existing_numeric_id_cannot_be_reassigned():
    p = {"name":"Player One","fargo_id":str(UUID(int=101)),"fargo_numeric_id":"5"}
    rows = [{"provider_id":"6","name":p["name"],"state":"WA"}]
    assert suggest_crosswalk(rows,[p])["held"][0]["reason"] == "numeric_id_conflict"


def test_batch_load_no_network():
    rows, maps, players = [], {}, []
    for i in range(1,5001):
        name=f"Synthetic {i:05}"
        uid=str(UUID(int=i))
        rows.append({"provider_id":str(i),"name":name,"state":"WA","rating":"500","robustness":"2000","observed_at":"2026-12-26"})
        maps[str(i)]={"reviewed":True,"name":name,"state":"WA","fargo_id":uid}
        players.append({"name":name,"fargo_id":uid,"fargo":480,"fargo_robustness":"1900"})
    assert len(suggest_crosswalk(rows,players)["suggestions"]) == 5000
    result=build_proposal(rows,maps,players,today=date(2026,12,26))
    assert len(result["import_rows"])==20 and result["deferred"]==4980 and not result["held"]
