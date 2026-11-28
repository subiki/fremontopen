"""Regression tests for size budgets: normal history growth must not freeze stats."""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "check_static_data_budget.py"


class StaticDataBudgetTests(unittest.TestCase):
    def check(self, player_bytes, cache_bytes=17000, stats=None, extra=()):
        with tempfile.TemporaryDirectory() as directory:
            report = Path(directory) / "report.json"
            report.write_text(json.dumps({
                "cache": {"bytes": cache_bytes, "stats_sections": stats or {}},
                "largest_files": [{"path": "data/players/example/matches.json", "bytes": player_bytes}],
            }), encoding="utf-8")
            return subprocess.run([sys.executable, str(SCRIPT), "--report", str(report), *extra],
                                  capture_output=True, text=True)

    def test_incident_payload_warns_without_blocking(self):
        result = self.check(707687)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("WARNING", result.stdout)

    def test_hard_player_limit_still_blocks(self):
        self.assertNotEqual(self.check(1500001).returncode, 0)

    def test_boot_budget_still_blocks(self):
        self.assertNotEqual(self.check(707687, stats={"players": 1}).returncode, 0)

    def test_cache_budget_still_blocks(self):
        self.assertNotEqual(self.check(707687, cache_bytes=1100001).returncode, 0)

    def test_explicit_limit_still_blocks(self):
        self.assertNotEqual(self.check(707687, extra=("--player-limit", "700000")).returncode, 0)


if __name__ == "__main__":
    unittest.main()
