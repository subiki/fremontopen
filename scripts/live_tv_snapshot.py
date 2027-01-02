"""Read-only Challonge station snapshots for the public TV."""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
from pathlib import Path
import subprocess
import time
from urllib.parse import urlencode
from urllib.request import Request, build_opener, HTTPRedirectHandler
from urllib.error import HTTPError

SLUG = "4bs8ball122626"
BASE = "https://api.challonge.com/v2.1/tournaments/" + SLUG
END = dt.datetime(2026, 12, 27, 3, 0, tzinfo=dt.timezone.utc)  # 7 PM PT
START = dt.datetime(2026, 12, 26, 20, 45, tzinfo=dt.timezone.utc)
CAP = 650
INTERVAL = 60
TABLES = [f"Table {i}" for i in range(1, 5)]
EVENT = {"ball": 8, "race_a": 2, "race_b": 2, "break_rule": "Loser breaks"}


def load_event_catalog(slug, catalog):
    data = json.loads(Path(catalog).read_text(encoding="utf-8"))
    if data.get("schema") != 1 or not isinstance(data.get("events"), list):
        raise Stop("Invalid event catalog")
    found = [e for e in data["events"] if e.get("slug") == slug]
    if len(found) != 1 or not re.fullmatch(r"4bs[89]ball[0-9]{6}", slug):
        raise Stop("Unregistered event")
    e = found[0]
    if e.get("archived") is True:
        raise Stop("Archived event cannot be collected")
    try:
        start = dt.datetime.fromisoformat(e["collection_start"])
        end = dt.datetime.fromisoformat(e["collection_end"])
        display_start = dt.datetime.fromisoformat(e["starts_at"])
        if any(d.tzinfo is None for d in (start,end,display_start)) or not display_start <= start < end or (end-start).total_seconds() > 8*3600:
            raise ValueError()
        if not slug.startswith("4bs"+str(e["ball"])) or e["ball"] not in (8,9) or display_start.strftime("%m%d%y") != slug[-6:]:
            raise ValueError()
        if any(type(e[k]) is not int or not 1<=e[k]<=99 for k in ("race_a","race_b")):
            raise ValueError()
        if not isinstance(e["break_rule"],str) or not 0<len(e["break_rule"])<=50:
            raise ValueError()
    except (KeyError, TypeError, ValueError):
        raise Stop("Invalid event metadata") from None
    return e,start,end


def configure_event(slug, catalog, cap):
    global SLUG, BASE, START, END, CAP, EVENT
    e,start,end = load_event_catalog(slug,catalog)
    if cap is not None and not 3 <= cap <= 650:
        raise Stop("Invalid explicitly approved call cap")
    SLUG=slug
    BASE="https://api.challonge.com/v2.1/tournaments/"+slug
    START,END,CAP=start,end,cap
    EVENT={k:e[k] for k in ("ball","race_a","race_b","break_rule")}


def utcnow():
    return dt.datetime.now(dt.timezone.utc)


class Stop(RuntimeError):
    pass


class Inconsistent(Stop):
    pass


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class Client:
    def __init__(self, secret, used_before=0):
        if not secret:
            raise Stop("Challonge credential unavailable")
        self.secret = secret
        if used_before < 0 or (CAP is not None and used_before >= CAP):
            raise Stop("Invalid prior-request accounting")
        self.used = used_before

    def list(self, resource):
        if resource not in {"participants", "matches", "stations"}:
            raise Stop("Unsupported resource")
        output, seen = [], set()
        for page in range(1, 11):
            if not START <= utcnow() < END or (CAP is not None and self.used >= CAP):
                raise Stop("Date window or request cap reached")
            query = urlencode({"community_id": "fremontopen", "page": page, "per_page": 100})
            request = Request(f"{BASE}/{resource}.json?{query}", headers={
                "Authorization": self.secret, "Authorization-Type": "v1",
                "Accept": "application/json", "Content-Type": "application/vnd.api+json",
                "User-Agent": "FremontOpen-TV/1.0"
            })
            self.used += 1  # Count attempted requests, including errors.
            try:
                with build_opener(NoRedirect).open(request, timeout=20) as response:
                    payload = json.load(response)
            except HTTPError as exc:
                raise Stop(f"{resource} HTTP {exc.code}; stopping without retry") from None
            except Exception:
                raise Stop(f"{resource} read failed; stopping without retry") from None
            batch = payload.get("data")
            if not isinstance(batch, list):
                raise Stop(f"Invalid {resource} collection")
            for record in batch:
                rid = identifier(record.get("id"))
                if not rid or rid in seen:
                    raise Stop(f"Incomplete or repeated {resource} page")
                seen.add(rid)
                output.append(record)
            links = payload.get("links") or {}
            if not links.get("next") and len(batch) < 100:
                return output
            if not batch:
                raise Stop(f"Incomplete {resource} pagination")
        raise Stop(f"{resource} pagination limit")


def identifier(raw):
    if isinstance(raw, (int, str)) and not isinstance(raw, bool) and str(raw).isdigit() and int(raw) > 0:
        return str(raw)
    return None


def number(raw):
    try:
        return int(raw) if raw is not None and not isinstance(raw, bool) else None
    except (TypeError, ValueError):
        return None


def attrs(record):
    return record.get("attributes") or {}


def player_id(record, side):
    a = attrs(record)
    # JSON:API relationships may be top-level or nested in the provider example.
    for rel in (record.get("relationships"), a.get("relationships")):
        if isinstance(rel, dict):
            data = (rel.get(side) or {}).get("data")
            if isinstance(data, dict):
                value = identifier(data.get("id"))
                if value:
                    return value
    return identifier(a.get(side + "_id"))


def live_ranks(players, matches):
    # Double elimination: active A side is tied first, active B side ties
    # behind undefeated players. Eliminated players place by elimination
    # round, never by number of wins (byes and longer B paths skew wins).
    losses = {pid: [] for pid in players}
    for m in matches:
        a = attrs(m)
        if a.get("state") != "complete":
            continue
        ids = [player_id(m, "player1"), player_id(m, "player2")]
        if not all(ids) or ids[0] == ids[1]:
            continue
        winner = identifier(a.get("winner_id")) or player_id(m, "winner")
        rnd = number(a.get("round"))
        if winner not in ids or not all(pid in losses for pid in ids) or not rnd:
            return {}
        loser = ids[1] if winner == ids[0] else ids[0]
        losses[loser].append(rnd)
    keys = {}
    for pid, rounds in losses.items():
        if len(rounds) < 2:
            keys[pid] = (len(rounds), 0, 0)
        elif len(rounds) == 2:
            lower = [abs(r) for r in rounds if r < 0]
            # A second loss in grand finals is later than any B-side round.
            keys[pid] = (2, 1, -max(lower)) if lower else (2, 0, -max(rounds))
        else:
            return {}
    return {pid: 1 + sum(other < key for other in keys.values()) for pid, key in keys.items()}


def event_records(players, matches):
    records={pid:[0,0] for pid in players}
    for m in matches:
        a=attrs(m)
        if a.get("state")!="complete":
            continue
        ids=[player_id(m,"player1"),player_id(m,"player2")]
        if not all(ids) or ids[0]==ids[1]:
            continue
        winner=identifier(a.get("winner_id")) or player_id(m,"winner")
        if winner not in ids or not all(pid in records for pid in ids):
            return {}
        loser=ids[1] if winner==ids[0] else ids[0]
        records[winner][0]+=1
        records[loser][1]+=1
    return records


def add_observed_times(snapshot, previous):
    # Observed assignment/ready duration is a lower bound, not an invented
    # official start time. Reset on any gap, table reassignment or pairing change.
    def key(kind,row):
        return (kind,row["match"],tuple(p["name"] for p in row["players"]))
    current={}
    now=snapshot["as_of"]
    if previous and previous.get("tournament")==snapshot["tournament"]:
        gap=(dt.datetime.fromisoformat(now)-dt.datetime.fromisoformat(previous["as_of"])).total_seconds()
        if 0<=gap<=snapshot["refresh_seconds"]+30:
            for t in previous["tables"]:
                if t.get("match"):
                    m=t["match"]
                    current[key(t["table"],m)]=m.get("observed_since",previous["as_of"])
            for m in previous["ready"]:
                current[key("ready",m)]=m.get("observed_since",previous["as_of"])
    for t in snapshot["tables"]:
        if t.get("match"):
            m=t["match"]
            m["observed_since"]=current.get(key(t["table"],m),now)
    for m in snapshot["ready"]:
        m["observed_since"]=current.get(key("ready",m),now)
    return snapshot


def official_final_ranks(participants, players):
    # List participants v2.1 includes final_rank. Accept only a complete,
    # consistent roster and competition ranking (1, 2, 3, 4, 5, 5, 7...).
    ranks = {}
    for p in participants:
        pid = identifier(p.get("id"))
        if pid not in players:
            continue
        rank = number(attrs(p).get("final_rank"))
        if rank is None or rank < 1 or rank > len(players) or pid in ranks:
            return {}
        ranks[pid] = rank
    if set(ranks) != set(players) or not ranks:
        return {}
    ordered = sorted(ranks.values())
    if ordered.count(1) != 1 or any(rank != 1 + sum(other < rank for other in ordered) for rank in ordered):
        return {}
    return ranks


def project(participants, matches, stations, timestamp, calls):
    players = {}
    for p in participants:
        a, pid = attrs(p), identifier(p.get("id"))
        name = a.get("name")
        if pid and isinstance(name, str) and name.strip():
            display_name = name.strip().rstrip("*").strip()
            if display_name:
                players[pid] = {"name": display_name[:100], "seed": number(a.get("seed"))}
    complete = bool(matches) and all(attrs(m).get("state") == "complete" for m in matches)
    final_ranks = official_final_ranks(participants, players) if complete else {}
    ranks = final_ranks or live_ranks(players, matches)
    rank_source = "challonge-final" if final_ranks else "bracket-position"
    for pid, rank in ranks.items():
        players[pid]["rank"] = rank
    records=event_records(players,matches)
    by_id, open_matches, pending_matches, match_players, pending_count = {}, [], [], {}, 0
    unresolved = False
    for m in matches:
        a, mid = attrs(m), identifier(m.get("id"))
        if not mid:
            raise Inconsistent("Invalid match ID")
        state = a.get("state")
        if state == "pending":
            pending_count += 1
        ids = [player_id(m, "player1"), player_id(m, "player2")]
        both = all(ids) and ids[0] != ids[1]
        if state == "open" and (not both or not all(pid in players for pid in ids)):
            unresolved = True
        pair = [players[pid] for pid in ids] if both and all(pid in players for pid in ids) else None
        row = {"match": str(a.get("identifier") or mid)[:20], "round": number(a.get("round")),
               "order": number(a.get("suggested_play_order")), "players": pair}
        by_id[mid] = (state, row)
        match_players[mid] = set(ids) if pair else set()
        if state == "open" and pair:
            open_matches.append((mid, row))
        elif state == "pending" and pair and row["order"] is not None:
            # Require-station mode leaves determined queued matches pending.
            pending_matches.append((mid, row))
    if unresolved:
        raise Inconsistent("Participant roster does not recognize open match")
    table_map = {}
    assigned_ids = set()
    for s in stations:
        a = attrs(s)
        name = a.get("name")
        if name in table_map:
            raise Inconsistent("Duplicate station assignment")
        mid = identifier(a.get("match_id"))
        if mid:
            if mid in assigned_ids:
                raise Inconsistent("Duplicate assigned match")
            assigned_ids.add(mid)
            state, row = by_id.get(mid, (None, None))
            if row is None:
                raise Inconsistent("Station refers to an unknown match")
        # Unknown or renamed stations are not displayed, but their matches
        # remain assigned and must not be called again from the ready queue.
        if name not in TABLES:
            continue
        if mid:
            table_map[name] = {"table": name, "status": "assigned" if state == "open" and row["players"] else "waiting", "match": row if state == "open" and row["players"] else None}
        else:
            table_map[name] = {"table": name, "status": "available", "match": None}
    # A table may be taken out of service as the bracket winds down.
    # Do not invent an available station or freeze all other tables.
    for name in TABLES:
        if name not in table_map:
            table_map[name] = {"table": name, "status": "waiting", "match": None, "reason": "not_listed"}
    def order(item):
        _, row = item
        # Suggested order is the provider's bracket scheduler. Use bracket round
        # and participant seeds only as tie-breakers; no speculative table assignment.
        return (row["order"] if row["order"] is not None else 10**9,
                abs(row["round"]) if row["round"] is not None else 10**9,
                tuple(sorted(p["seed"] if p["seed"] is not None else 10**9 for p in row["players"])),
                row["match"])
    occupied = set().union(*(match_players[mid] for mid in assigned_ids))
    candidates = list(open_matches)
    # A pre-start bracket can have provisional pairings; don't call them yet.
    if open_matches or assigned_ids or any(state == "complete" for state, _ in by_id.values()):
        candidates.extend(pending_matches)
    ready = [row for mid, row in sorted(candidates, key=order)
             if mid not in assigned_ids and not (match_players[mid] & occupied)]
    # If no match records exist, never pretend registrations have been placed in matches.
    phase = "complete" if complete else ("pre-start" if not matches or (not open_matches and pending_count == len(matches)) else "active")
    completed = sum(state == "complete" for state, _ in by_id.values())
    return {"schema": 1, "tournament": SLUG, "event": dict(EVENT),
            "progress": {"completed": completed, "total": len(matches)},
            "as_of": timestamp.isoformat(), "calls": calls,
            "refresh_seconds": INTERVAL, "phase": phase, "rank_source": rank_source, "tables": [table_map[name] for name in TABLES],
            "ready": ready, "pending_count": pending_count, "participant_count": len(players),
            "standings": [{"name": players[pid]["name"], "rank": players[pid].get("rank"),
                           "today_wins": records[pid][0] if pid in records else None,
                           "today_losses": records[pid][1] if pid in records else None}
                          for pid in sorted(players, key=lambda pid: (players[pid].get("rank",10**9),players[pid]["name"].casefold()))]}


def publish(data, path, upload):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    tmp.replace(path)
    subprocess.run([upload, str(path)], check=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--upload", required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--used-before", type=int, default=0)
    parser.add_argument("--event")
    parser.add_argument("--catalog", default="frontend/public/tv/events.json")
    parser.add_argument("--cap",type=int)
    args = parser.parse_args()
    if args.event:
        configure_event(args.event,args.catalog,args.cap if args.cap != 0 else None)
    elif args.cap is not None:
        raise SystemExit("Cap requires registered event")
    client = Client(os.environ.get("CHALLONGE_API_KEY"), args.used_before)
    roster = None
    last = None
    try:
        while utcnow() < END and (CAP is None or client.used < CAP):
            matches = client.list("matches")
            known = {identifier(p.get("id")) for p in roster or []}
            referenced = {pid for m in matches for side in ("player1", "player2") if (pid := player_id(m, side))}
            # Before starting, refresh roster along with matches; after start,
            # only refresh if match IDs reference a new participant.
            # One bounded roster refresh on completion obtains final_rank.
            all_complete=bool(matches) and all(attrs(m).get("state")=="complete" for m in matches)
            if roster is None or not matches or not referenced.issubset(known) or all_complete:
                roster = client.list("participants")
            stations = client.list("stations")
            try:
                candidate = project(roster, matches, stations, utcnow(), client.used)
            except Inconsistent as exc:
                print(f"Skipped inconsistent snapshot: {exc}; attempted {client.used}{f'/{CAP}' if CAP is not None else ''}", flush=True)
                if CAP is not None and client.used + 2 > CAP:
                    break
                time.sleep(min(INTERVAL, max(0, (END-utcnow()).total_seconds())))
                continue
            add_observed_times(candidate,last)
            publish(candidate, args.output, args.upload)
            last = candidate
            print(f"Published {last['phase']}: {len(last['ready'])} ready, {client.used}{f'/{CAP}' if CAP is not None else ''} requests", flush=True)
            if last["phase"] == "complete" or (CAP is not None and client.used + 2 > CAP):
                break
            time.sleep(min(INTERVAL, max(0, (END-utcnow()).total_seconds())))
    except Stop as exc:
        print(f"Collection stopped: {exc}; attempted {client.used}{f'/{CAP}' if CAP is not None else ''}", flush=True)
        if last is None:
            raise SystemExit(1)
    finally:
        print(f"Total API requests: {client.used}{f'/{CAP}' if CAP is not None else ''}", flush=True)
    if last is None:
        raise SystemExit("No consistent snapshot published")


if __name__ == "__main__":
    main()
