"""從 OpenStreetMap 的台灣資料檔收集餐飲店，切成方格檔給網站讀。

資料來源是 Geofabrik 每天產出的 taiwan-latest.osm.pbf（約 330 MB）。
只留下 OSM 上真的有的欄位：名稱、位置、料理種類、營業時間、地址、電話、網站、
素食／外帶等標記。**不產生任何評分、評論數或推薦人**——OSM 沒有這些資料，
以前用亂數補上的做法已經拿掉。

用法：
    python collector/collect.py taiwan-latest.osm.pbf
    python collector/collect.py tests/fixtures/sample.osm --out /tmp/data --force

輸出（預設 web/data/）：
    index.json          資料日期、總數、每個方格有幾家
    tiles/<y>_<x>.json  0.02° × 0.02°（約 2 公里見方）的方格，y = floor(lat*50)、x = floor(lng*50)
                        （台北市中心一平方公里就有上百家店，方格要小，手機才不用一次載好幾 MB）

保護：新資料比上一版少超過 25% 就拒絕覆蓋並以非 0 結束（--force 可略過），
避免 OSM 或下載出問題時把網站資料清空。
"""
from __future__ import annotations

import argparse
import json
import math
import shutil
import sys
from datetime import datetime, timezone, timedelta
from pathlib import Path

import osmium

sys.path.insert(0, str(Path(__file__).resolve().parent))
from classifier import classify_restaurant, extract_style_traits  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_OUT = ROOT / "web" / "data"
TAIPEI = timezone(timedelta(hours=8))

AMENITIES = {"restaurant", "cafe", "fast_food", "ice_cream", "food_court"}
AMENITY_LABEL = {"restaurant": "餐廳", "cafe": "咖啡廳", "fast_food": "速食", "ice_cream": "冰品", "food_court": "美食街"}

# OSM cuisine 值 → 中文（沒列到的保留原文）
CUISINE_LABEL = {
    "japanese": "日式", "sushi": "壽司", "ramen": "拉麵", "udon": "烏龍麵", "soba": "蕎麥麵",
    "izakaya": "居酒屋", "tonkatsu": "豬排", "yakiniku": "燒肉", "yakitori": "串燒", "curry": "咖哩",
    "chinese": "中式", "taiwanese": "台式", "cantonese": "粵菜", "sichuan": "川菜", "hong_kong": "港式",
    "dim_sum": "港點", "noodle": "麵食", "noodles": "麵食", "dumpling": "水餃", "dumplings": "水餃",
    "beef_noodle": "牛肉麵", "hot_pot": "火鍋", "hotpot": "火鍋", "shabu-shabu": "涮涮鍋",
    "korean": "韓式", "thai": "泰式", "vietnamese": "越式", "indian": "印度", "malaysian": "馬來西亞",
    "italian": "義式", "pizza": "披薩", "pasta": "義大利麵", "burger": "漢堡", "american": "美式",
    "french": "法式", "steak_house": "牛排", "steak": "牛排", "mexican": "墨西哥", "spanish": "西班牙",
    "western": "西式", "brunch": "早午餐", "breakfast": "早餐", "sandwich": "三明治", "chicken": "炸雞",
    "fried_chicken": "炸雞", "seafood": "海鮮", "barbecue": "燒烤", "bbq": "燒烤", "vegetarian": "素食",
    "vegan": "純素", "coffee_shop": "咖啡", "coffee": "咖啡", "tea": "茶飲", "bubble_tea": "手搖飲",
    "dessert": "甜點", "cake": "蛋糕", "bakery": "烘焙", "ice_cream": "冰品", "shaved_ice": "刨冰",
    "regional": "地方菜", "asian": "亞洲", "international": "異國", "fish": "魚料理", "rice": "飯類",
    "congee": "粥", "soup": "湯品", "kebab": "沙威瑪", "donut": "甜甜圈", "crepe": "可麗餅",
}

YES = {"yes", "only", "limited"}


def flags_of(tags) -> list[str]:
    """OSM 的屬性標記 → 網站上的篩選旗標（只收 OSM 明確寫了的）。"""
    out = []
    veg = tags.get("diet:vegetarian", "")
    vegan = tags.get("diet:vegan", "")
    if veg in YES or vegan in YES or "vegetarian" in tags.get("cuisine", "") or "vegan" in tags.get("cuisine", ""):
        out.append("veg")
    if tags.get("takeaway", "") in YES:
        out.append("takeaway")
    if tags.get("delivery", "") in YES:
        out.append("delivery")
    if tags.get("outdoor_seating", "") == "yes":
        out.append("outdoor")
    if tags.get("wheelchair", "") in ("yes", "designated"):
        out.append("wheelchair")
    if tags.get("internet_access", "") in ("wlan", "yes", "wifi"):
        out.append("wifi")
    return out


def address_of(tags) -> str:
    full = tags.get("addr:full", "")
    if full:
        return full
    parts = [tags.get(k, "") for k in ("addr:city", "addr:district", "addr:street", "addr:housenumber")]
    s = "".join(p for p in parts if p)
    if s and tags.get("addr:housenumber") and not s.endswith("號"):
        s += "號"
    return s


def record_of(kind: str, osm_id: int, tags, lat: float, lng: float) -> dict | None:
    name = (tags.get("name:zh") or tags.get("name") or "").strip()
    if len(name) < 2:
        return None
    amenity = tags.get("amenity", "")
    category = classify_restaurant(name, {"cuisine": tags.get("cuisine", ""), "amenity": amenity})
    cuisines = [c.strip() for c in tags.get("cuisine", "").split(";") if c.strip()]
    rec = {
        "id": f"{kind}{osm_id}",
        "name": name,
        "lat": round(lat, 5),
        "lng": round(lng, 5),
        "category": category,
        "type": AMENITY_LABEL.get(amenity, "餐廳"),
    }
    optional = {
        "nameEn": (tags.get("name:en") or "").strip(),
        "brand": (tags.get("brand:zh") or tags.get("brand") or "").strip(),
        "cuisine": [CUISINE_LABEL.get(c.lower(), c) for c in cuisines][:4],
        "traits": extract_style_traits(name, category),
        "hours": (tags.get("opening_hours") or "").strip(),
        "address": address_of(tags),
        "phone": (tags.get("phone") or tags.get("contact:phone") or "").strip(),
        "website": (tags.get("website") or tags.get("contact:website") or "").strip(),
        "flags": flags_of(tags),
    }
    rec.update({k: v for k, v in optional.items() if v})
    return rec


class FoodHandler(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.items: list[dict] = []

    def _add(self, kind, obj, lat, lng):
        rec = record_of(kind, obj.id, obj.tags, lat, lng)
        if rec:
            self.items.append(rec)

    def node(self, n):
        if n.tags.get("amenity") in AMENITIES and n.location.valid():
            self._add("n", n, n.location.lat, n.location.lon)

    def way(self, w):
        if w.tags.get("amenity") not in AMENITIES:
            return
        pts = [(nd.location.lat, nd.location.lon) for nd in w.nodes if nd.location.valid()]
        if len(pts) > 1 and pts[0] == pts[-1]:  # 封閉的輪廓頭尾是同一點，不要算兩次
            pts.pop()
        if pts:  # 建築輪廓取頂點平均當位置，對一家店的尺度夠準
            self._add("w", w, sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts))


TILE_SCALE = 50  # 1 / 方格邊長（度）。前端用同樣的 floor(lat * scale) 算，兩邊浮點結果一致


def tile_key(lat: float, lng: float) -> str:
    return f"{math.floor(lat * TILE_SCALE)}_{math.floor(lng * TILE_SCALE)}"


def collect(source: Path) -> list[dict]:
    handler = FoodHandler()
    handler.apply_file(str(source), locations=True)
    # 同一家店偶爾同時有點和建築兩筆：同名且相距 50 公尺內只留一筆（點優先）
    kept: dict[str, list[dict]] = {}
    for rec in sorted(handler.items, key=lambda r: (r["id"][0] != "n", r["id"])):
        same_name = kept.setdefault(rec["name"], [])
        if all(distance_m(rec, other) > 50 for other in same_name):
            same_name.append(rec)
    return sorted((r for group in kept.values() for r in group), key=lambda r: r["id"])


def distance_m(a: dict, b: dict) -> float:
    dy = (a["lat"] - b["lat"]) * 111_320
    dx = (a["lng"] - b["lng"]) * 111_320 * math.cos(math.radians(a["lat"]))
    return math.hypot(dx, dy)


def write(items: list[dict], out: Path, force: bool) -> dict:
    index_path = out / "index.json"
    if index_path.exists() and not force:
        prev = json.loads(index_path.read_text(encoding="utf-8")).get("count", 0)
        if prev and len(items) < prev * 0.75:
            raise SystemExit(f"新資料 {len(items)} 筆比上一版 {prev} 筆少超過 25%，保留上一版（要覆蓋請加 --force）")

    tiles: dict[str, list] = {}
    for rec in items:
        tiles.setdefault(tile_key(rec["lat"], rec["lng"]), []).append(rec)

    now = datetime.now(timezone.utc)
    index = {
        "asOf": now.astimezone(TAIPEI).date().isoformat(),
        "generatedAt": now.isoformat(timespec="seconds").replace("+00:00", "Z"),
        "source": "OpenStreetMap contributors (ODbL), via Geofabrik",
        "tileScale": TILE_SCALE,
        "count": len(items),
        "tiles": {k: len(v) for k, v in sorted(tiles.items())},
    }

    # 先寫到暫存資料夾，全部成功才換上去，網站不會讀到寫一半的資料
    tmp = out.with_name(out.name + ".tmp")
    shutil.rmtree(tmp, ignore_errors=True)
    (tmp / "tiles").mkdir(parents=True)
    for key, recs in tiles.items():
        (tmp / "tiles" / f"{key}.json").write_text(
            json.dumps(recs, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    (tmp / "index.json").write_text(json.dumps(index, ensure_ascii=False, indent=1), encoding="utf-8")
    shutil.rmtree(out, ignore_errors=True)
    tmp.rename(out)
    return index


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("source", type=Path, help=".osm.pbf 或 .osm 檔")
    ap.add_argument("--out", type=Path, default=DEFAULT_OUT)
    ap.add_argument("--force", action="store_true", help="略過資料量驟減的保護")
    args = ap.parse_args(argv)
    items = collect(args.source)
    index = write(items, args.out, args.force)
    print(f"收錄 {index['count']} 家、{len(index['tiles'])} 個方格 → {args.out}")


if __name__ == "__main__":
    main()
