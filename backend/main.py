import json
import math
import os
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

from fastapi import FastAPI, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from classifier import CATEGORIES, classify_restaurant, extract_style_traits
from collect_restaurants import (
    CURATED_RESTAURANTS,
    collect_snapshot,
    enrich_curated,
    enrich_osm_element,
    fetch_hub_overpass,
)
from rl_recommender import rl_agent

ROOT = Path(__file__).resolve().parent
SNAPSHOT_PATH = ROOT / "restaurants_snapshot.json"
EXTENSION_DIR = ROOT.parent / "extension"

app = FastAPI(title="AI 美食雷達 API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class Feedback(BaseModel):
    id: str
    liked: bool


def haversine(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0
    dlat = math.radians(lat2 - lat1)
    dlon = math.radians(lon2 - lon1)
    a = (
        math.sin(dlat / 2) ** 2
        + math.cos(math.radians(lat1))
        * math.cos(math.radians(lat2))
        * math.sin(dlon / 2) ** 2
    )
    return r * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))


# Auto-reloading in-memory snapshot cache
_snapshot_cache = {"mtime": None, "data": None}


def get_snapshot() -> dict:
    if SNAPSHOT_PATH.exists():
        mtime = SNAPSHOT_PATH.stat().st_mtime
        if _snapshot_cache["mtime"] != mtime or _snapshot_cache["data"] is None:
            try:
                _snapshot_cache["data"] = json.loads(SNAPSHOT_PATH.read_text(encoding="utf-8"))
                _snapshot_cache["mtime"] = mtime
            except Exception:
                pass
        if _snapshot_cache["data"]:
            return _snapshot_cache["data"]

    # Graceful fallback to curated baseline if snapshot has not been built yet
    curated = [enrich_curated(c) for c in CURATED_RESTAURANTS]
    return {
        "checkedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "asOf": datetime.now(timezone.utc).date().isoformat(),
        "source": "curated_fallback",
        "regions": [],
        "totalCount": len(curated),
        "restaurants": curated,
    }


def feature_vector(features: dict) -> list[float]:
    return [
        float(features.get("cp_value", 7)),
        float(features.get("taste", 7)),
        float(features.get("service", 7)),
        float(features.get("environment", 7)),
        float(features.get("waiting_time", 6)),
    ]


def cosine_similarity(v1: list[float], v2: list[float]) -> float:
    dot = sum(a * b for a, b in zip(v1, v2))
    n1 = math.sqrt(sum(a * a for a in v1))
    n2 = math.sqrt(sum(b * b for b in v2))
    if n1 == 0 or n2 == 0:
        return 0.0
    return dot / (n1 * n2)


def compute_similar(target: dict, pool: list[dict], less_waiting_only: bool = False, limit: int = 5) -> list[dict]:
    """Hybrid similarity (wardrobe-watch style): 5D feature cosine + category/trait overlap."""
    target_vec = feature_vector(target.get("features", {}))
    target_traits = set(target.get("traits") or extract_style_traits(target["name"], target.get("category", "")))
    target_waiting = float(target.get("features", {}).get("waiting_time", 5))
    results = []

    for cand in pool:
        if cand["id"] == target["id"] or cand["name"] == target["name"]:
            continue
        cand_waiting = float(cand.get("features", {}).get("waiting_time", 5))
        if less_waiting_only and cand_waiting <= target_waiting:
            continue

        same_cat = cand.get("category") == target.get("category")
        cand_traits = set(cand.get("traits") or extract_style_traits(cand["name"], cand.get("category", "")))
        shared_traits = sorted(target_traits & cand_traits)

        if not same_cat and not shared_traits:
            continue

        vec_sim = cosine_similarity(target_vec, feature_vector(cand.get("features", {})))
        # Normalize cosine similarity in [0.85, 1.0] into [0, 1] for sharper differentiation
        scaled_vec = max(0.0, min(1.0, (vec_sim - 0.85) / 0.15))

        text_score = (0.55 if same_cat else 0.0) + min(0.45, 0.22 * len(shared_traits))
        combined = 0.58 * scaled_vec + 0.42 * text_score

        dist = haversine(target["lat"], target["lng"], cand["lat"], cand["lng"])
        # Slight boost for nearby alternatives within 5km
        proximity_bonus = 0.08 if dist <= 3.0 else (0.04 if dist <= 8.0 else 0.0)
        final_score = min(0.99, combined + proximity_bonus)

        reasons = []
        if same_cat:
            reasons.append(cand["category"])
        reasons.extend(shared_traits[:2])
        better_waiting = cand_waiting > target_waiting
        if better_waiting:
            reasons.append("更免排隊")

        item = dict(cand)
        item["distance_km"] = round(dist, 1)
        item["q_value"] = rl_agent.get_q_value(cand["id"])
        item["similarity"] = round(final_score * 100)
        item["better_waiting"] = better_waiting
        item["reason"] = " · ".join(reasons) if reasons else "五維評價特徵相近"
        results.append((final_score, dist, item))

    results.sort(key=lambda x: (-x[0], x[1]))
    return [item for _, _, item in results[:limit]]


@app.get("/api/snapshot")
async def get_snapshot_info():
    snap = get_snapshot()
    return {
        "checkedAt": snap.get("checkedAt"),
        "asOf": snap.get("asOf"),
        "source": snap.get("source"),
        "regions": snap.get("regions", []),
        "totalCount": len(snap.get("restaurants", [])),
    }


@app.get("/api/scan")
async def scan_nearby(
    min_rating: float = Query(4.0),
    min_reviews: int = Query(100),
    require_blogger: bool = Query(False),
    lat: float = Query(25.0339),
    lng: float = Query(121.5644),
    radius: float = Query(5.0),
    q: str = Query(""),
):
    snap = get_snapshot()
    pool = snap.get("restaurants", [])
    data_mode = "snapshot"

    # Fast local Haversine filter on pre-built snapshot
    nearby = []
    for rest in pool:
        dist = haversine(lat, lng, rest["lat"], rest["lng"])
        if dist <= radius:
            nearby.append((dist, rest))

    # Secondary fallback: if user clicked a remote area outside pre-indexed hubs (<3 matches), try live Overpass
    if len(nearby) < 3:
        live_elements = fetch_hub_overpass("即時補抓", lat, lng, int(min(radius, 5.0) * 1000), 60)
        if live_elements:
            data_mode = "snapshot+live"
            existing_names = {r["name"] for _, r in nearby}
            for el in live_elements:
                rec = enrich_osm_element(el)
                if rec and rec["name"] not in existing_names:
                    existing_names.add(rec["name"])
                    dist = haversine(lat, lng, rec["lat"], rec["lng"])
                    if dist <= radius:
                        nearby.append((dist, rec))

    keyword = q.strip().lower()
    categorized = defaultdict(list)
    total_matched = 0

    for dist, rest in nearby:
        if rest["rating"] < min_rating or rest["review_count"] < min_reviews:
            continue
        if require_blogger and not rest.get("bloggers"):
            continue
        if keyword:
            haystack = f"{rest['name']} {rest.get('category', '')} {' '.join(rest.get('traits', []))}".lower()
            if keyword not in haystack:
                continue

        processed = dict(rest)
        processed["distance_km"] = round(dist, 1)
        processed["q_value"] = rl_agent.get_q_value(rest["id"])
        cat = processed.get("category") or classify_restaurant(processed["name"])
        processed["category"] = cat
        categorized[cat].append(processed)
        total_matched += 1

    result_data = []
    for cat in CATEGORIES:
        if categorized[cat]:
            categorized[cat].sort(key=lambda r: (-r["q_value"], -r["rating"], r["distance_km"]))
            result_data.append({"category": cat, "restaurants": categorized[cat]})

    return {
        "meta": {
            "checkedAt": snap.get("checkedAt"),
            "asOf": snap.get("asOf"),
            "source": snap.get("source"),
            "mode": data_mode,
            "totalSnapshot": len(pool),
            "matchedCount": total_matched,
        },
        "categories": result_data,
    }


@app.get("/api/similar")
async def get_similar_restaurants(
    id: str = Query(...),
    less_waiting_only: bool = Query(False),
    limit: int = Query(5, ge=1, le=12),
):
    snap = get_snapshot()
    pool = snap.get("restaurants", [])
    target = next((r for r in pool if r["id"] == id), None)
    if not target:
        return {"target": None, "similar": []}
    similar = compute_similar(target, pool, less_waiting_only=less_waiting_only, limit=limit)
    return {"target": target, "similar": similar}


@app.post("/api/feedback")
async def give_feedback(feedback: Feedback):
    reward = 1.0 if feedback.liked else -1.0
    new_q = rl_agent.update(feedback.id, reward)
    return {"status": "success", "new_q_value": new_q}


@app.post("/api/refresh")
async def trigger_refresh(force: bool = Query(False)):
    try:
        snap = collect_snapshot(SNAPSHOT_PATH, force=force)
        _snapshot_cache["mtime"] = None
        return {
            "status": "updated",
            "checkedAt": snap["checkedAt"],
            "totalCount": snap["totalCount"],
            "regions": snap["regions"],
        }
    except Exception as exc:
        return {"status": "retained_previous", "error": str(exc)}


@app.get("/")
async def root():
    return FileResponse(EXTENSION_DIR / "popup.html")


app.mount("/", StaticFiles(directory=str(EXTENSION_DIR)), name="extension_ui")

if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=8000)
