"""Single-file static bundler for AI 美食雷達 (inspired by wardrobe-watch/build.py).

Bundles popup.html, popup.css, chart.js, popup.js, and backend/restaurants_snapshot.json
into a single self-contained dist/index.html that:
- Works offline by double-clicking (file://) without running FastAPI
- Can be deployed directly to GitHub Pages, Cloudflare Pages, or Netlify
"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent
EXT_DIR = ROOT / "extension"
BACKEND_DIR = ROOT / "backend"
DIST_DIR = ROOT / "dist"


def js_safe_json(obj) -> str:
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c")


def build():
    snapshot_path = BACKEND_DIR / "restaurants_snapshot.json"
    if not snapshot_path.exists():
        raise FileNotFoundError(f"Snapshot not found: {snapshot_path}. Run backend/collect_restaurants.py first.")

    snapshot = json.loads(snapshot_path.read_text(encoding="utf-8"))
    html = (EXT_DIR / "popup.html").read_text(encoding="utf-8")
    css = (EXT_DIR / "popup.css").read_text(encoding="utf-8")
    chart_js = (EXT_DIR / "chart.js").read_text(encoding="utf-8")
    app_js = (EXT_DIR / "popup.js").read_text(encoding="utf-8")

    # Inline CSS, Chart.js, embedded snapshot, and popup.js
    standalone = html.replace(
        '<link rel="stylesheet" href="popup.css?v=4">',
        f"<style>\n{css}\n</style>",
    )
    standalone = standalone.replace(
        '<script src="chart.js"></script>',
        f"<script>\n{chart_js}\n</script>",
    )
    standalone = standalone.replace(
        "<!--EMBEDDED_SNAPSHOT-->",
        f"<script>window.EMBEDDED_SNAPSHOT={js_safe_json(snapshot)};</script>",
    )
    standalone = standalone.replace(
        '<script src="popup.js?v=4"></script>',
        f"<script>\n{app_js}\n</script>",
    )

    DIST_DIR.mkdir(parents=True, exist_ok=True)
    out_file = DIST_DIR / "index.html"
    out_file.write_text(standalone, encoding="utf-8")
    size_kb = out_file.stat().st_size / 1024
    print(f"Built standalone site: {out_file} ({size_kb:.1f} KB, {len(snapshot.get('restaurants', []))} restaurants)")


if __name__ == "__main__":
    build()
