"""Bounded Fargo refresh from an explicitly authorized CSV or JSON snapshot.

The tournament exporter continues to consume the ordinary player overrides.
No FargoRate website, app, or legacy search API is assumed to be a feed.
"""
import argparse
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
import json
from pathlib import Path
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import urllib.robotparser

from fargo_refresh import (
    DEFAULT_CACHE, DEFAULT_OVERRIDES, ID_COLUMNS, NAME_COLUMNS, RATING_COLUMNS, ROBUSTNESS_COLUMNS,
    USER_AGENT, _canonical_header, _first_present, _load_overrides, _parse_rows,
    _source_row_to_override, _validate_public_source_url, atomic_json, override_lock,
)
from name_cleaning import player_name_key

DEFAULT_LIMIT = 20
RECHECK_DAYS = 30
RETRY_DAYS = 7
DENIAL = {401, 403, 407, 429, 451}
MAX_SOURCE_BYTES = 8 * 1024 * 1024
# Explicit allowlist for logs and public Actions artifacts. Detailed decisions
# are useful for a private local pilot, not public run output.
PUBLIC_REPORT_FIELDS = (
    "status", "updated", "skipped", "ambiguous", "failed", "dry_run",
    "checked_at", "attempted", "deferred", "fresh_35_days", "rated", "missing",
    "reason",
)


class SourceError(ValueError):
    def __init__(self, reason, retry_seconds=0, pause=False):
        super().__init__(reason)
        self.retry_seconds = retry_seconds
        self.pause = pause


class DailyLimit(Exception):
    pass


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def _retry_seconds(header, now):
    if not header:
        return 0
    try:
        return max(0, int(header))
    except ValueError:
        try:
            return max(0, int((parsedate_to_datetime(header) - now).total_seconds()) + 1)
        except (ValueError, OverflowError, TypeError):
            return 0


def _read_response(opener, url, max_size, now):
    try:
        request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "text/plain,application/json,text/csv"})
        with opener.open(request, timeout=15) as response:
            data = response.read(max_size + 1)
            kind = response.headers.get_content_type()
    except urllib.error.HTTPError as exc:
        code = exc.code
        retry = _retry_seconds(exc.headers.get("Retry-After"), now)
        exc.close()
        if code in DENIAL:
            raise SourceError(f"access denied or rate limited (HTTP {code})",
                              max(retry, 86400), pause=code != 429) from None
        if 300 <= code < 400:
            raise SourceError("unexpected redirect; use the authorized final URL") from None
        raise SourceError(f"feed returned HTTP {code}", retry) from None
    except (OSError, ValueError):
        raise SourceError("feed request failed") from None
    if len(data) > max_size:
        raise SourceError("response exceeded size limit")
    try:
        return data.decode("utf-8-sig"), kind
    except UnicodeDecodeError:
        raise SourceError("feed must be UTF-8") from None


def read_feed(path, url, delay, now):
    if path:
        with path.open("rb") as f:
            payload = f.read(MAX_SOURCE_BYTES + 1)
        if len(payload) > MAX_SOURCE_BYTES:
            raise SourceError("feed exceeded size limit")
        return payload.decode("utf-8-sig"), path.suffix.lower().lstrip(".")
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme != "https" or parsed.username or parsed.password or parsed.fragment:
        raise SourceError("use the authorized HTTPS URL without credentials or fragments")
    _validate_public_source_url(url)
    # Redirects (including robots redirects) are never followed. Require a
    # readable policy rather than assuming permission on network/HTTP failure.
    opener = urllib.request.build_opener(NoRedirect())
    robots_url = urllib.parse.urlunparse(("https", parsed.netloc, "/robots.txt", "", "", ""))
    robots, kind = _read_response(opener, robots_url, 512 * 1024, now)
    if kind != "text/plain" or robots.lstrip().startswith('<'):
        raise SourceError("unexpected robots.txt response type")
    policy = urllib.robotparser.RobotFileParser()
    policy.parse(robots.splitlines())
    # Use the most restrictive applicable policy when rules overlap.
    path = urllib.parse.quote(urllib.parse.unquote(parsed.path + ('?' + parsed.query if parsed.query else '')))
    groups = [*policy.entries, policy.default_entry]
    denied = any(group and group.applies_to(USER_AGENT) and any(
        not rule.allowance and (rule.applies_to(path) or '%2A' in rule.path or '%24' in rule.path)
        for rule in group.rulelines) for group in groups)
    if denied or not policy.can_fetch(USER_AGENT, url):
        raise SourceError("robots.txt disallows the configured feed", pause=True)
    rate = policy.request_rate(USER_AGENT)
    rate_delay = rate.seconds / rate.requests if rate and rate.requests > 0 else 0
    wait = max(5, delay, policy.crawl_delay(USER_AGENT) or 0, rate_delay)
    if wait > 600:
        raise SourceError('robots pacing exceeds this job window; use an authorized local export')
    time.sleep(wait)
    payload, kind = _read_response(opener, url, MAX_SOURCE_BYTES, now)
    if kind == "application/json" or kind.endswith("+json"):
        return payload, "json"
    if kind in {"text/csv", "application/csv"}:
        return payload, "csv"
    raise SourceError("unexpected feed response type; expected CSV or JSON")


def _at(value):
    try:
        stamp = datetime.fromisoformat(value.replace("Z", "+00:00"))
        return stamp if stamp.tzinfo else stamp.replace(tzinfo=timezone.utc)
    except (AttributeError, TypeError, ValueError):
        return datetime.min.replace(tzinfo=timezone.utc)


def _id(value):
    return str(value or "").strip().casefold()


def _source(text, kind, now, label):
    if kind not in {"csv", "json"}:
        raise SourceError("expected an authorized CSV or JSON export")
    rows = _parse_rows(text, kind)
    if not rows:
        raise SourceError("empty or unrecognized export")
    by_id, by_name = defaultdict(list), defaultdict(list)
    for row in rows:
        if not isinstance(row, dict):
            raise SourceError("unexpected export row")
        normalized = {_canonical_header(str(k)): v for k, v in row.items()}
        name = _first_present(normalized, NAME_COLUMNS)
        fid = _first_present(normalized, ID_COLUMNS)
        raw_rating = _first_present(normalized, RATING_COLUMNS)
        robustness = _first_present(normalized, (*ROBUSTNESS_COLUMNS, 'fargo_robustness'))
        if robustness is not None and (isinstance(robustness, bool)
                or not isinstance(robustness, (str, int)) or not str(robustness).strip().isascii()
                or not str(robustness).strip().isdigit()):
            raise SourceError('invalid robustness in export')
        if robustness is not None:
            normalized['robustness'] = str(int(robustness))
        # Do not coerce nested JSON, booleans or fractional numeric values.
        if (not isinstance(name, str) or not isinstance(raw_rating, (str, int, float))
                or isinstance(raw_rating, bool)
                or (fid is not None and (not isinstance(fid, (str, int)) or isinstance(fid, bool)))):
            raise SourceError("unexpected export row")
        try:
            rating = float(raw_rating)
            entry = _source_row_to_override(normalized, now.isoformat(), label) if rating.is_integer() else None
        except (ValueError, OverflowError):
            entry = None
        if not entry:
            raise SourceError("invalid rating or player name in export")
        if _id(entry.get("fargo_id")):
            by_id[_id(entry["fargo_id"])].append(entry)
        by_name[player_name_key(entry["name"])].append(entry)
    return by_id, by_name


def _activity(matches):
    dates = {}
    for match in matches:
        if not isinstance(match, dict):
            continue
        when = _at(match.get("completed_at"))
        for side in ("winner", "loser"):
            if match.get(side + "_entry_type") == "singles_player" and match.get(side + "_name"):
                key = player_name_key(match[side + "_name"])
                dates[key] = max(dates.get(key, when), when)
    return dates


def plan(index, matches, overrides, state, feed, now, limit=DEFAULT_LIMIT, allow_names=False):
    if not isinstance(index, list) or not index:
        raise ValueError("empty or invalid player index")
    players = overrides["players"]
    if not all(isinstance(v, dict) for v in players.values()):
        raise ValueError("invalid overrides row")
    existing_keys = defaultdict(list)
    for name in players:
        existing_keys[player_name_key(name)].append(name)
    names, local_ids = Counter(), defaultdict(set)
    candidates = []
    seen_uids = set()
    activity = _activity(matches)
    attempts = state["attempts"]
    for row in index:
        if not isinstance(row, dict) or not isinstance(row.get("name"), str) or not row.get("id"):
            raise ValueError("player index rows require stable id and name")
        uid, name = str(row["id"]), row["name"]
        if uid in seen_uids:
            raise ValueError("duplicate player index id")
        seen_uids.add(uid)
        key = player_name_key(name)
        names[key] += 1
        keys = existing_keys[key]
        matched_key = keys[0] if len(keys) == 1 else name
        old = players.get(matched_key, {})
        index_id, override_id = _id(row.get("fargo_id")), _id(old.get("fargo_id"))
        for fid in {index_id, override_id} - {""}:
            local_ids[fid].add(key)
        saved = {**row, **old}
        checked = _at(saved.get("fargo_updated_at") or saved.get("updated_at"))
        if checked > now:
            checked = _at(None)
        candidates.append((uid, name, key, matched_key, saved, checked, len(keys) > 1 or
                           bool(index_id and override_id and index_id != override_id)))
    for name, row in players.items():
        if _id(row.get("fargo_id")):
            local_ids[_id(row["fargo_id"])].add(player_name_key(name))

    def eligible(row):
        uid, _, _, _, saved, checked, _ = row
        return ((not saved.get("fargo") or checked <= now - timedelta(days=RECHECK_DAYS))
                and _at(attempts.get(uid)) <= now - timedelta(days=RETRY_DAYS))

    def priority(row):
        uid, _, key, _, saved, checked, _ = row
        played = max(activity.get(key, _at(None)), _at(saved.get("last_played_at")))
        recent = played >= now - timedelta(days=90) or bool(saved.get("attendance_streak", 0))
        # Rotate oldest attempt cohorts first so a small daily batch or an
        # export missing many players cannot starve the rest of the index.
        return (_at(attempts.get(uid)).toordinal(), not recent, bool(saved.get('fargo')),
                checked, -played.toordinal(), uid)

    queue = sorted((row for row in candidates if eligible(row)), key=priority)
    ids, source_names = feed
    counts = Counter(updated=0, skipped=0, ambiguous=0, failed=0)
    results = []
    for uid, name, key, match_key, saved, _, conflicted in queue[:limit]:
        fid = _id(saved.get("fargo_id"))
        options = ids[fid] if fid else source_names[key]
        result = "skipped"
        entry = options[0] if len(options) == 1 else None
        incoming = _id(entry.get("fargo_id")) if entry else ""
        if conflicted or names[key] != 1 or len(options) > 1 or (
            fid and local_ids[fid] != {key}
        ) or (entry and incoming and (len(ids[incoming]) != 1 or local_ids[incoming] - {key})):
            result = "ambiguous"
        elif not entry and fid and source_names[key]:
            result = "ambiguous"  # No name fallback for a linked player.
        elif entry and not fid and not allow_names:
            result = "ambiguous"  # Operator must validate name matches/source scope.
        elif entry:
            change = {k: v for k, v in entry.items() if k != "name"}
            old = dict(players.get(match_key, {}))
            # Old URL/confidence describe a previous lookup, not this source.
            for field in ("fargo_source_url", "source_url", "fargo_confidence", "confidence",
                          "last_checked", "updated_at", "source"):
                old.pop(field, None)
            for field in ("fargo_id", "fargo_robustness"):
                if field not in change and saved.get(field):
                    change[field] = saved[field]
            players[match_key] = {**old, **change}
            if incoming:
                local_ids[incoming].add(key)
            result = "updated"
        counts[result] += 1
        attempts[uid] = now.isoformat()
        results.append({"player_id": uid, "player": name, "outcome": result})
    rated = [players.get(row[3], {}).get("fargo", row[4].get("fargo")) for row in candidates]
    fresh = sum(bool(rating) and _at(players.get(row[3], {}).get("fargo_updated_at")
                                    or row[4].get("fargo_updated_at")) >= now - timedelta(days=35)
                for rating, row in zip(rated, candidates))
    return {
        **counts, "attempted": len(results), "deferred": len(queue) - len(results),
        "fresh_35_days": fresh, "rated": sum(bool(r) for r in rated),
        "missing": sum(not r for r in rated), "results": results,
        "status": ("updated" if counts["updated"] == len(results) else "partial")
                  if counts["updated"] else ("no_updates" if results else "no_due_players"),
    }


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__)
    source = p.add_mutually_exclusive_group(required=True)
    source.add_argument("--source-file", type=Path)
    source.add_argument("--source-url")
    p.add_argument("--source-approved", action="store_true",
                   help="Confirm automated access and Fremont Open publication rights")
    p.add_argument("--allow-name-matches", action="store_true",
                   help="Only for an authorized, identity-verified tournament-scoped export")
    p.add_argument("--players-file", type=Path, default=DEFAULT_CACHE)
    p.add_argument("--recent-matches", type=Path, default=DEFAULT_CACHE.with_name("recent-matches.json"))
    p.add_argument("--overrides", type=Path, default=DEFAULT_OVERRIDES)
    p.add_argument("--state", type=Path, default=DEFAULT_OVERRIDES.with_name("fargo_refresh_state.json"))
    p.add_argument("--report", type=Path, required=True)
    p.add_argument("--limit", type=int, default=DEFAULT_LIMIT)
    p.add_argument("--source-label", default="authorized-fargo-export")
    p.add_argument("--delay", type=float, default=5)
    p.add_argument("--dry-run", action="store_true")
    p.add_argument("--aggregate-only", action="store_true", help="Omit player identities and individual outcomes from report")
    args = p.parse_args(argv)
    if not 1 <= args.limit <= 100 or not 5 <= args.delay <= 600:
        p.error("limit must be 1–100; delay must be 5–600 seconds")
    if not args.source_approved and (args.source_url or not args.dry_run):
        p.error("authorized source and publication rights must be confirmed")
    paths = [args.report, args.state, args.overrides, args.players_file, args.recent_matches]
    if args.source_file:
        paths.append(args.source_file)
    if len({p.resolve() for p in paths}) != len(paths):
        p.error("input, report, state, and override files must be distinct")
    now = datetime.now(timezone.utc)
    report = {"status": "failed", "updated": 0, "skipped": 0, "ambiguous": 0,
              "failed": 1, "dry_run": args.dry_run, "checked_at": now.isoformat()}
    try:
        with override_lock(args.overrides):
            state = json.loads(args.state.read_text(encoding="utf-8")) if args.state.exists() else {"attempts": {}}
            if not isinstance(state, dict) or not isinstance(state.get("attempts"), dict):
                raise ValueError("invalid Fargo refresh state")
            day = now.date().isoformat()
            daily = state.get("daily", {})
            if not isinstance(daily, dict):
                raise ValueError("invalid daily state")
            spent = daily.get("attempted", 0) if daily.get("utc_date") == day else 0
            if type(spent) is not int or spent < 0:
                raise ValueError("invalid daily attempts")
            left = args.limit - spent
            if left <= 0:
                raise DailyLimit
            if state.get("source_paused"):
                raise SourceError("source paused after access denial; resolve permission before resetting")
            if _at(state.get("not_before")) > now:
                raise SourceError("source cooldown has not elapsed")
            index = json.loads(args.players_file.read_text(encoding="utf-8"))["players"]
            matches = json.loads(args.recent_matches.read_text(encoding="utf-8"))
            if not isinstance(matches, list):
                raise ValueError("invalid recent match export")
            original = args.overrides.read_bytes() if args.overrides.exists() else None
            overrides = _load_overrides(args.overrides)
            try:
                payload, kind = read_feed(args.source_file, args.source_url, args.delay, now)
                feed = _source(payload, kind, now, args.source_label)
            except SourceError as exc:
                if not args.dry_run and (exc.pause or exc.retry_seconds):
                    if exc.pause:
                        state["source_paused"] = True
                    else:
                        state["not_before"] = (now + timedelta(seconds=min(exc.retry_seconds, 315360000))).isoformat()
                    atomic_json(args.state, state)
                raise
            result = plan(index, matches, overrides, state, feed, now, left, args.allow_name_matches)
            if not args.dry_run:
                current = args.overrides.read_bytes() if args.overrides.exists() else None
                if current != original:
                    raise ValueError("overrides changed concurrently; rerun from current data")
                if result["updated"]:
                    atomic_json(args.overrides, overrides)
                if result["attempted"]:
                    state.pop("not_before", None)
                    state["daily"] = {"utc_date": day, "attempted": spent + result["attempted"]}
                    atomic_json(args.state, state)
            report.update(result)
    except DailyLimit:
        report.update(status="daily_limit", failed=0)
    except SourceError as exc:
        report["reason"] = str(exc)
    except (OSError, KeyError, TypeError, ValueError, OverflowError):
        # Don't put source URLs, account identifiers, or provider bodies in logs.
        report["reason"] = "input, lock, or filesystem error; check configuration and data"
    public_report = {k: report[k] for k in PUBLIC_REPORT_FIELDS if k in report}
    atomic_json(args.report, public_report if args.aggregate_only else report)
    print(json.dumps(public_report))
    return 0 if report["status"] in {"updated", "partial"} else (2 if report["status"] in {"no_due_players", "daily_limit"} else 1)


if __name__ == "__main__":
    raise SystemExit(main())
