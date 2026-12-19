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
    assert not any("歇業" in r["name"] for r in items)
    assert len(items) == 6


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
    assert index["count"] == 6
    assert index["tiles"] == {"1252_6077": 2, "1207_6033": 2, "1149_6010": 2}
    saved = json.loads((out / "index.json").read_text(encoding="utf-8"))
    assert saved["count"] == 6 and "OpenStreetMap" in saved["source"]
    tile = json.loads((out / "tiles" / "1252_6077.json").read_text(encoding="utf-8"))
    assert {r["id"] for r in tile} == {"n1", "n5"}
    assert not (tmp_path / "data.tmp").exists()


def test_drop_protection(items, tmp_path):
    out = tmp_path / "data"
    collect.write(items, out, force=False)
    with pytest.raises(SystemExit):
        collect.write(items[:2], out, force=False)
    # 拒絕時舊資料原封不動
    assert json.loads((out / "index.json").read_text(encoding="utf-8"))["count"] == 6
    assert collect.write(items[:2], out, force=True)["count"] == 2


def test_vegetarian_by_name_and_translated_cuisine(items):
    r = by_name(items, "天慈素食")
    assert r["category"] == "素食"
    assert "veg" in r["flags"]
    assert r["cuisine"] == ["鐵板燒", "中式"]
    # 電話原樣保留（可能有好幾支），拆開與撥號連結由網頁處理
    assert r["phone"] == "+886 4 2222 3333;+886 912 345 678"


@pytest.mark.parametrize("name, tags, expected", [
    # 店名夠明確：就算 OSM 標成別的也以店名為準
    ("三媽臭臭鍋", {"cuisine": "taiwanese"}, "火鍋"),
    ("八方雲集", {}, "中式"),
    ("美而美早餐店", {}, "早餐"),
    ("50嵐", {"amenity": "cafe"}, "飲料甜點"),
    ("路易莎咖啡", {"amenity": "cafe"}, "咖啡廳"),
    ("阿華越南河粉", {}, "越式"),
    # 中英文黏在一起的店名也要認得英文單字
    ("玩麵PASTA", {}, "西式"),
    ("早耕brunch", {}, "早餐"),
    # 英文只比對整個單字：Barista 不是 Bar
    ("Barista", {"amenity": "cafe"}, "咖啡廳"),
    # 以前會誤判的
    ("幸福食堂", {}, "綜合美食"),            # 「食堂」不等於日式
    ("韓月食堂", {"cuisine": "korean"}, "韓式"),
    ("蘭州拉麵", {}, "中式"),
    ("周氏燒肉飯", {}, "中式"),              # 燒肉飯不是日式燒肉
    ("義大利麵屋", {}, "西式"),              # 不能因為「麵屋」變日式
    ("夏蕾義式手工冰淇淋", {}, "飲料甜點"),
    ("鍋貼酸辣湯早餐店", {}, "早餐"),        # 以前因為「酸辣湯」被歸到泰式
    ("CoCo壹番屋", {"cuisine": "curry;japanese"}, "日式"),
    ("馬友友印度廚房", {"cuisine": "curry;indian"}, "綜合美食"),  # 印度咖哩不是日式
    ("雙醬咖哩", {}, "日式"),                # 沒有其他線索時，咖哩專賣多半是日式
    # OSM 寫了好幾種料理：第一個認得的為主；steak 不能因為裡面有 tea 被當成飲料
    ("某某餐廳", {"cuisine": "chinese;sandwich"}, "中式"),
    ("另一家餐廳", {"cuisine": "steak"}, "西式"),
    # 什麼線索都沒有
    ("好地方", {"amenity": "cafe"}, "咖啡廳"),
    ("好地方", {"amenity": "ice_cream"}, "飲料甜點"),
    ("好地方", {"amenity": "restaurant"}, "綜合美食"),
])
def test_classifier(name, tags, expected):
    from classifier import CATEGORIES, classify_restaurant
    assert expected in CATEGORIES
    assert classify_restaurant(name, tags) == expected


def test_traits():
    from classifier import extract_style_traits
    assert extract_style_traits("一蘭拉麵") == ["拉麵"]
    assert extract_style_traits("蘭州拉麵") == []          # 中式拉麵不算日式拉麵那一類
    assert extract_style_traits("義大利麵屋") == ["義大利麵披薩"]
    assert extract_style_traits("好地方") == []


def test_as_of_is_the_data_date_not_the_run_date(items, tmp_path):
    from datetime import datetime, timezone
    # 2026-12-01 20:00 UTC 在台北已經是 12-02
    index = collect.write(items, tmp_path / "data", force=False, as_of=datetime(2026, 12, 1, 20, 0, tzinfo=timezone.utc))
    assert index["asOf"] == "2026-12-02"
    assert index["generatedAt"] > "2026-12-02"
    # 手寫的測試檔沒有資料時間
    assert collect.data_time(FIXTURE) is None


def test_data_time_reads_the_pbf_header(tmp_path):
    import osmium
    from datetime import datetime, timezone
    header = osmium.io.Header()
    header.set("osmosis_replication_timestamp", "2026-12-13T21:20:35Z")  # Geofabrik 的檔頭就是這樣寫
    pbf = tmp_path / "tiny.osm.pbf"
    writer = osmium.SimpleWriter(str(pbf), header=header)
    writer.add_node(osmium.osm.mutable.Node(id=1, location=(121.5, 25.0), tags={"amenity": "cafe", "name": "測試咖啡"}))
    writer.close()
    assert collect.data_time(pbf) == datetime(2026, 12, 13, 21, 20, 35, tzinfo=timezone.utc)
    assert [r["name"] for r in collect.collect(pbf)] == ["測試咖啡"]
