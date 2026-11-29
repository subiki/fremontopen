import contextlib
from datetime import datetime, timedelta, timezone
import io
from email.message import Message
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
import urllib.error

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import fargo_incremental as f


NOW = datetime(2026, 11, 28, 20, tzinfo=timezone.utc)


def record(uid, name, **fields):
    return dict(id=uid, name=name, **fields)


def match(name):
    return dict(winner_name=name, winner_entry_type="singles_player", completed_at=NOW.isoformat())


def feed(*rows):
    return f._source(json.dumps(rows), "json", NOW, "test-export")


class IncrementalTests(unittest.TestCase):
    def test_linked_id_wins_over_name_and_preserves_manual_fields(self):
        data = {"players": {"Example One": {"fargo_id": "Fr-1", "cue": "Keep me", "fargo": 590,
                                             "source_url": "legacy"}}}
        report = f.plan([record("p1", "Example One")], [], data, {"attempts": {}}, feed(
            dict(name="New Provider Spelling", fargo=611, fargo_id="FR-1", robustness=246),
            dict(name="Example One", fargo=412, fargo_id="fr-5"),
        ), NOW)
        self.assertEqual(report["status"], "updated")
        self.assertEqual(data["players"]["Example One"], {
            "fargo_id": "FR-1", "cue": "Keep me", "fargo": 611, "fargo_robustness": "246",
            "fargo_source": "test-export", "fargo_updated_at": NOW.isoformat(),
        })

    def test_conflicting_id_and_source_name_preserve_overrides(self):
        original = {"players": {"Example One": {"fargo_id": "known", "fargo": 612}}}
        report = f.plan([record("p1", "Example One")], [], original, {"attempts": {}}, feed(
            dict(name="Example One", fargo=412, fargo_id="different"),
        ), NOW, allow_names=True)
        self.assertEqual((report["updated"], report["ambiguous"]), (0, 1))
        self.assertEqual(original["players"]["Example One"]["fargo"], 612)

    def test_verified_name_opt_in_and_ambiguity(self):
        index = [record("1", "Unique Player"), record("2", "Shared Name"), record("3", "Shared Name")]
        rows = feed(dict(name="Unique Player", rating=565, fargo_id="verified"),
                    dict(name="Shared Name", rating=531, fargo_id="id-a"),
                    dict(name="Shared Name", rating=630, fargo_id="id-b"))
        for allowed in [False, True]:
            data = {"players": {}}
            s = {"attempts": {}}
            r = f.plan(index, [], data, s, rows, NOW, allow_names=allowed)
            self.assertEqual(r["updated"], int(allowed))
            self.assertEqual(r["ambiguous"], 3 - int(allowed))
            self.assertNotIn("Shared Name", data["players"])
            self.assertEqual(len(s["attempts"]), 3)

    def test_duplicate_claims_and_id_records_are_not_applied(self):
        idx = [record("1", "First Player", fargo_id="same"), record("2", "Second Player", fargo_id="same"),
               record("3", "Third Player", fargo_id="other")]
        src = feed(dict(name="First Player", rating=565, fargo_id="same"),
                   dict(name="Third Player", rating=531, fargo_id="other"),
                   dict(name="Third Player", rating=630, fargo_id="other"))
        r = f.plan(idx, [], {"players": {}}, {"attempts": {}}, src, NOW)
        self.assertEqual((r["updated"], r["ambiguous"]), (0, 3))

    def test_priority_default_limit_progress_and_freshness(self):
        idx = [record(f"p{i}", f"Active {i}") for i in range(25)]
        idx += [record("stale", "Rated Player", fargo=500, attendance_streak=1,
                       fargo_updated_at="2025-01-01T00:00:00Z"),
                record("fresh", "Fresh Player", fargo=501, attendance_streak=1,
                       fargo_updated_at=NOW.isoformat()),
                record("inactive", "Inactive Player")]
        matches = [match(row["name"]) for row in idx[:25]]
        src = feed(*(dict(name=row["name"], fargo=550, fargo_id=row["id"]) for row in idx))
        data, state = {"players": {}}, {"attempts": {}}
        first = f.plan(idx, matches, data, state, src, NOW, allow_names=True)
        self.assertEqual(first["updated"], f.DEFAULT_LIMIT)
        self.assertEqual(first["fresh_35_days"], 21)
        self.assertNotIn("stale", state["attempts"])
        second = f.plan(idx, matches, data, state, src, NOW + timedelta(days=1), allow_names=True)
        self.assertEqual(second["updated"], 7)
        self.assertEqual(len(data["players"]), 27)

    def test_oldest_rated_first_and_skipped_cooldown(self):
        idx = [record("old", "Long Ago", fargo=500, attendance_streak=1, fargo_updated_at="2025-05-01"),
               record("new", "Less Old", fargo=510, attendance_streak=1, fargo_updated_at="2026-09-01")]
        data, state = {"players": {}}, {"attempts": {}}
        empty_lookup = feed(dict(name="Other Player", fargo=500))
        self.assertEqual(f.plan(idx, [], data, state, empty_lookup, NOW, limit=1)["results"][0]["player_id"], "old")
        self.assertEqual(f.plan(idx, [], data, state, empty_lookup, NOW + timedelta(days=1), limit=1)
                         ["results"][0]["player_id"], "new")

    def test_invalid_and_empty_sources_fail_closed(self):
        for s in ('{}', '[]', '<html>blocked</html>', '[1]',
                  '[{"name":"Player One","rating":"inf"}]',
                  '[{"name":"Player One","rating":550,"robustness":{"games":1}}]'):
            with self.subTest(s=s), self.assertRaises(ValueError):
                f._source(s, 'json', NOW, 'test')
        src = f._source("name,fargo,fargo_id,robustness\nPlayer One,565,fr-1,456\n", "csv", NOW, "test")
        self.assertEqual(src[0]["fr-1"][0]["fargo_robustness"], "456")

    def test_robots_denial_does_not_request_feed(self):
        robots = "User-agent: *\nAllow: /\nDisallow: /feed\n"
        with patch.object(f, "_validate_public_source_url"), \
             patch.object(f, "_read_response", return_value=(robots, "text/plain")) as read:
            with self.assertRaisesRegex(f.SourceError, "robots.txt disallows"):
                f.read_feed(None, "https://example.org/feed.json", 5, NOW)
            self.assertEqual(read.call_count, 1)

    def test_fetch_paces_and_rejects_html(self):
        with patch.object(f, "_validate_public_source_url"), patch.object(f.time, "sleep") as pause, \
             patch.object(f, "_read_response", side_effect=[
                 ("User-agent: *\nCrawl-delay: 9", "text/plain"),
                 ("<html>blocked</html>", "text/html"),
             ]):
            with self.assertRaisesRegex(f.SourceError, "unexpected feed response type"):
                f.read_feed(None, "https://example.org/feed.json", 5, NOW)
            pause.assert_called_once_with(9)

    def test_rate_limit_honors_retry_after_without_followup(self):
        headers = Message()
        headers["Retry-After"] = "172800"
        err = urllib.error.HTTPError("https://example.org", 429, "rate limited", headers, io.BytesIO())
        with patch.object(f.urllib.request.OpenerDirector, "open", side_effect=err) as opened:
            with self.assertRaises(f.SourceError) as exc:
                f._read_response(f.urllib.request.build_opener(), "https://example.org", 4096, NOW)
            self.assertEqual(exc.exception.retry_seconds, 172800)
            self.assertEqual(opened.call_count, 1)

    def test_auth_denial_marks_source_as_paused(self):
        err = urllib.error.HTTPError("https://example.org", 403, "denied", Message(), io.BytesIO())
        with patch.object(f.urllib.request.OpenerDirector, "open", side_effect=err) as opened:
            with self.assertRaises(f.SourceError) as exc:
                f._read_response(f.urllib.request.build_opener(), "https://example.org", 4096, NOW)
            self.assertTrue(exc.exception.pause)
            self.assertEqual(opened.call_count, 1)

    def test_cross_process_lock_is_fail_closed(self):
        with tempfile.TemporaryDirectory() as root:
            p = Path(root) / "overrides.json"
            with f.override_lock(p), self.assertRaises(OSError):
                with f.override_lock(p):
                    self.fail("lock was acquired twice")

    def test_manual_import_shares_lock_with_incremental(self):
        from fargo_refresh import refresh_fargo_overrides
        with tempfile.TemporaryDirectory() as root:
            p = Path(root) / "overrides.json"
            with f.override_lock(p), self.assertRaises(OSError):
                refresh_fargo_overrides("name,fargo\nExample Player,600\n", "csv", ["Example Player"],
                                       overrides_path=p)
            self.assertFalse(p.exists())

    def test_unattempted_players_are_not_starved(self):
        index = [record("active", "Active Player", attendance_streak=1), record("other", "Other Player")]
        src = feed(dict(name="Other Player", rating=500))
        data = {"players": {}}
        state = {"attempts": {"active": (NOW - timedelta(days=14)).isoformat()}}
        report = f.plan(index, [], data, state, src, NOW, limit=1, allow_names=True)
        self.assertEqual(report["results"][0]["player_id"], "other")

    def test_cli_dry_run_commit_and_zero_matches(self):
        with tempfile.TemporaryDirectory() as root, contextlib.redirect_stdout(io.StringIO()):
            root = Path(root)
            index, recent, override, state, report, source = [
                root / n for n in ("index.json", "recent.json", "overrides.json", "state.json", "report.json", "input.json")
            ]
            index.write_text(json.dumps({"players": [record("1", "Fixture Player", fargo_id="f1")]}))
            recent.write_text("[]")
            override.write_text('{"players":{"Fixture Player":{"fargo":600,"fargo_id":"f1","note":"keep"}}}')
            original = override.read_bytes()
            source.write_text('[{"name":"Other Player","rating":500}]')
            args = ["--players-file", str(index), "--recent-matches", str(recent), "--overrides", str(override),
                    "--state", str(state), "--report", str(report), "--source-file", str(source), "--source-approved"]
            self.assertEqual(f.main(args + ["--dry-run"]), 1)
            self.assertEqual(json.loads(report.read_text())["status"], "no_updates")
            self.assertEqual(override.read_bytes(), original)
            self.assertFalse(state.exists())
            source.write_text('[{"name":"Fixture Player","fargo_id":"f1","rating":625}]')
            self.assertEqual(f.main(args + ["--dry-run"]), 0)
            self.assertEqual(json.loads(report.read_text())["results"][0]["player"], "Fixture Player")
            self.assertEqual(f.main(args + ["--dry-run", "--aggregate-only"]), 0)
            public = json.loads(report.read_text())
            self.assertEqual(public["updated"], 1)
            self.assertEqual(public["fresh_35_days"], 1)
            self.assertNotIn("results", public)
            self.assertNotIn("Fixture Player", report.read_text())
            self.assertNotIn("f1", report.read_text())
            self.assertEqual(override.read_bytes(), original)
            self.assertFalse(state.exists())
            self.assertEqual(f.main(args), 0)
            self.assertEqual(json.loads(override.read_text())["players"]["Fixture Player"]["fargo"], 625)
            self.assertIn("1", json.loads(state.read_text())["attempts"])
            self.assertEqual(f.main(args + ["--limit", "1"]), 2)
            self.assertEqual(json.loads(report.read_text())["status"], "daily_limit")

    def test_denial_persists_cooldown_without_refreshing_ratings(self):
        with tempfile.TemporaryDirectory() as root, contextlib.redirect_stdout(io.StringIO()):
            root = Path(root)
            for file, contents in [("players", '{"players":[]}'), ("recent", "[]"), ("overrides", '{"players":{}}')]:
                (root / file).write_text(contents)
            args = ["--players-file", str(root / "players"), "--recent-matches", str(root / "recent"),
                    "--overrides", str(root / "overrides"), "--state", str(root / "state"), "--report", str(root / "report"),
                    "--source-approved", "--source-url", "https://example.org/feed"]
            with patch.object(f, "read_feed", side_effect=f.SourceError("HTTP 429", 172800)) as read:
                self.assertEqual(f.main(args), 1)
                self.assertEqual(f.main(args), 1)
                read.assert_called_once()
            self.assertEqual((root / "overrides").read_text(), '{"players":{}}')
            self.assertIn("not_before", json.loads((root / "state").read_text()))


if __name__ == "__main__":
    unittest.main()
