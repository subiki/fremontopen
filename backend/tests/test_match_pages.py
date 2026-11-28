import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from export_static import _write_match_pages, MATCH_PAGE_MAX_BYTES


def test_paginated_history_preserves_all_rows_and_order(tmp_path):
    public = tmp_path / "public"
    player = public / "data" / "players" / "example"
    player.mkdir(parents=True)
    matches = [{"id": str(i), "winner_name": "José", "notes": "x" * 1000}
               for i in range(1801)]
    assert len(json.dumps(matches).encode()) > 1_500_000
    path = public / _write_match_pages(public, player, matches)
    manifest = json.loads(path.read_text())
    assert manifest["schema"] == "match-pages-v1"
    assert manifest["total"] == len(matches)
    assert sum(manifest["counts"]) == len(matches)
    assert manifest["counts"][-1] == 1
    reconstructed = []
    for page in manifest["pages"]:
        file = public / page
        assert file.stat().st_size <= MATCH_PAGE_MAX_BYTES
        reconstructed.extend(json.loads(file.read_text()))
    assert reconstructed == matches


@pytest.mark.parametrize("size", [0, 1, 50, 51])
def test_history_page_boundaries(tmp_path, size):
    player = tmp_path / "data" / "players" / "example"
    player.mkdir(parents=True)
    rows = [{"id": i} for i in range(size)]
    manifest = json.loads((tmp_path / _write_match_pages(tmp_path, player, rows)).read_text())
    assert len(manifest["pages"]) == (size + 49) // 50
    assert sum(manifest["counts"]) == size
