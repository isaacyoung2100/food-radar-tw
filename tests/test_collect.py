import json
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "collector"))

import collect  # noqa: E402

FIXTURE = ROOT / "tests" / "fixtures" / "sample.osm"


@pytest.fixture(scope="module")
def items():
    return collect.collect(FIXTURE)


def by_name(items, name):
    return next(r for r in items if r["name"] == name)


def test_only_named_food_places(items):
    names = {r["name"] for r in items}
    assert "某某銀行" not in names
    assert all(len(r["name"]) >= 2 for r in items)
    assert len(items) == 5


def test_no_fabricated_fields(items):
    # OSM 沒有評分、評論、推薦人——收集器絕對不能自己生出來
    forbidden = {"rating", "review_count", "reviews", "bloggers", "features", "sentiment_score"}
    for r in items:
        assert not forbidden & r.keys(), r


def test_real_fields_are_kept(items):
    r = by_name(items, "測試拉麵 忠孝店")
    assert r["id"] == "n1"
    assert r["category"] == "日式"
    assert r["cuisine"] == ["拉麵", "日式"]
    assert r["hours"] == "Mo-Fr 11:00-21:00; Sa,Su 11:00-22:00"
    assert r["address"] == "臺北市忠孝東路四段1號"
    assert set(r["flags"]) == {"veg", "takeaway"}
    assert by_name(items, "Sample Coffee")["flags"] == ["wifi"]
    assert by_name(items, "Sample Coffee")["type"] == "咖啡廳"


def test_way_uses_centroid_and_point_wins_duplicate(items):
    hotpot = by_name(items, "測試麻辣鍋")
    assert hotpot["id"] == "w101"
    assert hotpot["lat"] == pytest.approx(22.9901, abs=1e-5)
    assert hotpot["lng"] == pytest.approx(120.2001, abs=1e-5)
    assert hotpot["category"] == "火鍋"
    soup = [r for r in items if r["name"] == "測試牛肉湯"]
    assert [r["id"] for r in soup] == ["n6"]


def test_write_tiles_and_index(items, tmp_path):
    out = tmp_path / "data"
    index = collect.write(items, out, force=False)
    assert index["count"] == 5
    assert index["tiles"] == {"1252_6077": 2, "1207_6033": 1, "1149_6010": 2}
    saved = json.loads((out / "index.json").read_text(encoding="utf-8"))
    assert saved["count"] == 5 and "OpenStreetMap" in saved["source"]
    tile = json.loads((out / "tiles" / "1252_6077.json").read_text(encoding="utf-8"))
    assert {r["id"] for r in tile} == {"n1", "n5"}
    assert not (tmp_path / "data.tmp").exists()


def test_drop_protection(items, tmp_path):
    out = tmp_path / "data"
    collect.write(items, out, force=False)
    with pytest.raises(SystemExit):
        collect.write(items[:2], out, force=False)
    # 拒絕時舊資料原封不動
    assert json.loads((out / "index.json").read_text(encoding="utf-8"))["count"] == 5
    assert collect.write(items[:2], out, force=True)["count"] == 2
