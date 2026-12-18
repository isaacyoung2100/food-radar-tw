// 美食雷達：讀 data/ 的方格檔，在地圖與清單上顯示附近的店。
// 所有店名、地址等都是 OSM 上任何人可編輯的文字——一律用 textContent 放進畫面，不拼 HTML。
import {
    tileKeysFor, filterPlaces, sortPlaces, groupByCategory, similarPlaces,
    osmUrl, mapsUrl, safeUrl,
} from "./lib.js";

const FAV_KEY = "food_radar_favorites_v2";
const PREF_KEY = "food_radar_prefs_v2";
const PAGE = 40;
const FLAG_LABEL = { veg: "素食友善", takeaway: "可外帶", delivery: "外送", outdoor: "戶外座位", wheelchair: "無障礙", wifi: "Wi-Fi" };

const $ = (id) => document.getElementById(id);
const state = {
    index: null,
    tiles: new Map(),          // key → Promise<records[]>
    lat: 25.0418, lng: 121.5440,
    radius: 1.5,
    type: "",
    view: "explore",
    category: "",
    results: [],               // 目前篩選後（未分頁）的清單
    groups: [],
    shown: 0,
    scanSeq: 0,
};
let map, centerMarker, circle, pins;

// ---------- localStorage ----------
function load(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function store(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* 無痕模式或空間滿：不影響瀏覽 */ }
}
const favorites = () => load(FAV_KEY, []);
const prefs = () => load(PREF_KEY, {});

function toggleFavorite(r) {
    const list = favorites();
    const i = list.findIndex(x => x.id === r.id);
    if (i >= 0) list.splice(i, 1);
    else {
        const { distance_km, open, ...plain } = r; // 存原始資料，距離與營業狀態每次重算
        list.unshift(plain);
    }
    store(FAV_KEY, list);
    syncFavCount();
}
function setPref(id, value) {
    const p = prefs();
    if (p[id] === value) delete p[id]; else p[id] = value;
    store(PREF_KEY, p);
    return p[id] || 0;
}
function syncFavCount() { $("favCount").textContent = favorites().length; }

// ---------- 資料 ----------
async function loadIndex() {
    const res = await fetch("data/index.json", { cache: "no-cache" });
    if (!res.ok) throw new Error(`index.json HTTP ${res.status}`);
    state.index = await res.json();
}
function loadTile(key) {
    if (!state.tiles.has(key)) {
        const p = fetch(`data/tiles/${key}.json?v=${state.index.asOf}`)
            .then(r => { if (!r.ok) throw new Error(`${key} HTTP ${r.status}`); return r.json(); })
            .catch(err => { state.tiles.delete(key); throw err; });
        state.tiles.set(key, p);
    }
    return state.tiles.get(key);
}
async function placesAround(lat, lng, radius) {
    const keys = tileKeysFor(lat, lng, radius, state.index.tiles, state.index.tileScale);
    const parts = await Promise.all(keys.map(loadTile));
    return parts.flat();
}

// ---------- 篩選條件 ----------
function currentFilters() {
    return {
        lat: state.lat, lng: state.lng, radius: state.radius,
        keyword: $("keywordInput").value,
        type: state.type,
        flags: [...document.querySelectorAll("[data-flag]:checked")].map(x => x.dataset.flag),
        openNow: $("openNow").checked,
        now: new Date(),
    };
}

// ---------- 掃描 ----------
async function runScan() {
    if (!state.index) return;
    const seq = ++state.scanSeq;
    $("loading").classList.remove("hidden");
    let pool;
    try {
        pool = await placesAround(state.lat, state.lng, state.radius);
    } catch (err) {
        if (seq !== state.scanSeq) return;
        $("loading").classList.add("hidden");
        showMessage("載入失敗", "網路好像不穩，過一下再按一次城市或重新整理。");
        console.error(err);
        return;
    }
    if (seq !== state.scanSeq) return; // 期間又換了條件，丟掉舊結果
    $("loading").classList.add("hidden");
    const list = sortPlaces(filterPlaces(pool, currentFilters()), $("sortSelect").value, prefs());
    state.results = list;
    state.groups = groupByCategory(list);
    if (!state.groups.some(g => g.category === state.category)) state.category = "";
    const pill = $("matchedSummary");
    pill.textContent = `${list.length} 家`;
    pill.classList.toggle("hidden", !list.length);
    renderExplore();
}

function showMessage(title, body) {
    $("resultContainer").classList.remove("hidden");
    $("categoriesTabs").replaceChildren();
    const box = document.createElement("div");
    box.className = "empty-state";
    const h = document.createElement("h3"); h.textContent = title;
    const p = document.createElement("p"); p.textContent = body;
    box.append(h, p);
    $("restaurantList").replaceChildren(box);
    $("moreBtn").classList.add("hidden");
    pins.clearLayers();
}

// ---------- 畫面 ----------
function renderExplore() {
    if (state.view !== "explore") return;
    $("resultContainer").classList.remove("hidden");
    if (!state.results.length) {
        const hint = $("openNow").checked ? "，或取消「現在營業中」（很多店在 OSM 上沒寫營業時間）" : "";
        showMessage("這個範圍沒有符合的店", `試著把半徑調大、換個關鍵字${hint}。`);
        return;
    }
    renderTabs();
    const list = state.category
        ? state.groups.find(g => g.category === state.category).restaurants
        : state.results;
    state.shown = 0;
    $("restaurantList").replaceChildren();
    appendCards(list);
    drawPins(list);
}

function renderTabs() {
    const box = $("categoriesTabs");
    box.replaceChildren();
    const make = (label, cat, n) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "cat-tab" + (state.category === cat ? " active" : "");
        b.textContent = `${label} ${n}`;
        b.onclick = () => { state.category = cat; renderExplore(); };
        box.append(b);
    };
    make("全部", "", state.results.length);
    state.groups.forEach(g => make(g.category, g.category, g.restaurants.length));
}

function currentList() {
    if (state.view === "favorites") return favoriteResults();
    return state.category ? state.groups.find(g => g.category === state.category).restaurants : state.results;
}

function appendCards(list) {
    const next = list.slice(state.shown, state.shown + PAGE);
    const frag = document.createDocumentFragment();
    next.forEach(r => frag.append(card(r)));
    $("restaurantList").append(frag);
    state.shown += next.length;
    const more = $("moreBtn");
    more.classList.toggle("hidden", state.shown >= list.length);
    more.textContent = `顯示更多（還有 ${list.length - state.shown} 家）`;
}

function addInfo(dl, label, value, href) {
    if (!value) return;
    const dt = document.createElement("dt"); dt.textContent = label;
    const dd = document.createElement("dd");
    if (href) {
        const a = document.createElement("a");
        a.href = href; a.textContent = value;
        if (!href.startsWith("tel:")) { a.target = "_blank"; a.rel = "noopener noreferrer"; }
        dd.append(a);
    } else dd.textContent = value;
    dl.append(dt, dd);
}

function card(r) {
    const node = $("restaurantTemplate").content.cloneNode(true);
    const el = node.querySelector(".restaurant-card");
    const pref = prefs()[r.id] || 0;
    el.classList.toggle("disliked", pref < 0);

    node.querySelector(".cat-badge").textContent = r.category;
    node.querySelector(".type-badge").textContent = r.type;
    const open = node.querySelector(".open-badge");
    if (r.open === true) { open.textContent = "營業中"; open.classList.add("is-open"); }
    else if (r.open === false) { open.textContent = "休息中"; open.classList.add("is-closed"); }
    else open.remove();
    node.querySelector(".rest-distance-badge").textContent =
        r.distance_km !== undefined ? `${r.distance_km} km` : "";

    const name = node.querySelector(".rest-name");
    name.textContent = r.name;
    const fly = () => {
        map.flyTo([r.lat, r.lng], 17, { duration: 0.5 });
        if (window.matchMedia("(max-width: 860px)").matches) $("mainMap").scrollIntoView({ behavior: "smooth" });
    };
    name.onclick = fly;
    name.onkeydown = (e) => { if (e.key === "Enter") fly(); };
    const en = node.querySelector(".rest-name-en");
    if (r.nameEn && r.nameEn !== r.name) en.textContent = r.nameEn; else en.remove();

    const tags = node.querySelector(".trait-tags");
    const tagTexts = [...new Set([...(r.cuisine || []), ...(r.traits || [])])].slice(0, 4);
    tagTexts.forEach(t => { const s = document.createElement("span"); s.className = "trait-tag"; s.textContent = t; tags.append(s); });
    (r.flags || []).forEach(f => { const s = document.createElement("span"); s.className = "trait-tag flag"; s.textContent = FLAG_LABEL[f] || f; tags.append(s); });

    const dl = node.querySelector(".info-list");
    addInfo(dl, "營業時間", r.hours);
    addInfo(dl, "地址", r.address);
    addInfo(dl, "電話", r.phone, r.phone ? `tel:${r.phone.replace(/[^\d+]/g, "")}` : "");
    const site = safeUrl(r.website);
    addInfo(dl, "網站", site ? new URL(site).hostname.replace(/^www\./, "") : "", site);
    addInfo(dl, "品牌", r.brand && r.brand !== r.name ? r.brand : "");
    if (!dl.children.length) dl.remove();

    const fav = node.querySelector(".btn-fav");
    const syncFav = () => {
        const on = favorites().some(x => x.id === r.id);
        fav.textContent = on ? "♥" : "♡";
        fav.classList.toggle("active", on);
        fav.setAttribute("aria-label", on ? "取消收藏" : "加入收藏");
    };
    syncFav();
    fav.onclick = () => { toggleFavorite(r); syncFav(); if (state.view === "favorites") renderFavorites(); };

    const like = node.querySelector(".btn-like");
    const dislike = node.querySelector(".btn-dislike");
    const syncPref = (v) => {
        like.setAttribute("aria-pressed", String(v > 0)); like.classList.toggle("active", v > 0);
        dislike.setAttribute("aria-pressed", String(v < 0)); dislike.classList.toggle("active", v < 0);
        el.classList.toggle("disliked", v < 0);
    };
    syncPref(pref);
    like.onclick = () => syncPref(setPref(r.id, 1));
    dislike.onclick = () => syncPref(setPref(r.id, -1));

    node.querySelector(".map-link").href = mapsUrl(r);
    node.querySelector(".osm-link").href = osmUrl(r.id);
    node.querySelector(".btn-similar").onclick = () => openSimilar(r);
    return node;
}

function drawPins(list) {
    pins.clearLayers();
    for (const r of list) {
        const m = L.circleMarker([r.lat, r.lng], {
            radius: 6, color: "#ffffff", weight: 1.5,
            fillColor: r.open === false ? "#9aa59e" : "#1f5c43", fillOpacity: 0.9,
        });
        const box = document.createElement("div");
        const b = document.createElement("strong"); b.textContent = r.name;
        const s = document.createElement("div"); s.textContent = [r.category, r.type, r.open === true ? "營業中" : r.open === false ? "休息中" : ""].filter(Boolean).join(" · ");
        box.append(b, s);
        m.bindPopup(box);
        pins.addLayer(m);
    }
}

// ---------- 收藏 ----------
function favoriteResults() {
    const kw = $("keywordInput").value.trim().toLowerCase();
    const now = new Date();
    return filterPlaces(favorites(), { lat: state.lat, lng: state.lng, radius: Infinity, keyword: kw, now });
}
function renderFavorites() {
    $("categoriesTabs").replaceChildren();
    $("resultContainer").classList.remove("hidden");
    const list = favoriteResults();
    if (!list.length) {
        showMessage("還沒有收藏", "在清單裡按卡片右上角的 ♡ 就會出現在這裡。收藏只存在這台裝置的瀏覽器。");
        return;
    }
    state.shown = 0;
    $("restaurantList").replaceChildren();
    appendCards(list);
    drawPins(list);
}

function switchView(view) {
    state.view = view;
    document.querySelectorAll(".nav-item").forEach(a => a.classList.toggle("active", a.dataset.view === view));
    $("filtersPanel").classList.toggle("hidden", view === "favorites");
    if (view === "favorites") renderFavorites(); else renderExplore();
    setTimeout(() => map.invalidateSize(), 50);
}

// ---------- 找相似 ----------
async function openSimilar(target) {
    $("similarModalTitle").textContent = `和「${target.name}」相似的店`;
    const list = $("similarList");
    list.replaceChildren(Object.assign(document.createElement("p"), { className: "muted", textContent: "尋找中…" }));
    $("similarModal").classList.remove("hidden");
    $("closeSimilarBtn").focus();
    let found = [];
    try {
        found = similarPlaces(target, await placesAround(target.lat, target.lng, 3));
    } catch { /* 下面顯示沒有結果 */ }
    list.replaceChildren();
    if (!found.length) {
        list.append(Object.assign(document.createElement("p"), { className: "muted", textContent: "附近 3 公里內沒有找到類型相近的店。" }));
        return;
    }
    for (const r of found) {
        const row = document.createElement("div");
        row.className = "similar-item";
        const left = document.createElement("div");
        const h = document.createElement("h4"); h.textContent = r.name;
        const meta = document.createElement("div"); meta.className = "similar-meta";
        meta.textContent = `${r.distance_km} km · ${r.reason}`;
        left.append(h, meta);
        const a = document.createElement("a");
        a.className = "google-link"; a.href = mapsUrl(r); a.target = "_blank"; a.rel = "noopener noreferrer";
        a.textContent = "地圖 ↗";
        row.append(left, a);
        list.append(row);
    }
}
function closeSimilar() { $("similarModal").classList.add("hidden"); }

// ---------- 地圖與事件 ----------
function setCenter(lat, lng, pan) {
    state.lat = lat; state.lng = lng;
    centerMarker.setLatLng([lat, lng]);
    circle.setLatLng([lat, lng]);
    if (pan) map.fitBounds(circle.getBounds(), { padding: [20, 20] });
}

function initMap() {
    map = L.map("mainMap", { preferCanvas: true }).setView([state.lat, state.lng], 15);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> 貢獻者',
    }).addTo(map);
    centerMarker = L.marker([state.lat, state.lng], { title: "搜尋中心" }).addTo(map);
    circle = L.circle([state.lat, state.lng], {
        color: "#1f5c43", fillColor: "#1f5c43", fillOpacity: 0.06, weight: 1.5, radius: state.radius * 1000,
    }).addTo(map);
    pins = L.layerGroup().addTo(map);
    map.on("click", (e) => {
        setCenter(e.latlng.lat, e.latlng.lng, false);
        document.querySelectorAll(".hub-pill").forEach(b => b.classList.remove("active"));
        if (state.view !== "explore") switchView("explore");
        runScan();
    });
}

function bindEvents() {
    const radius = $("searchRadius");
    radius.addEventListener("input", () => {
        state.radius = Number(radius.value);
        $("radiusLabel").textContent = state.radius;
        circle.setRadius(state.radius * 1000);
    });
    radius.addEventListener("change", runScan);

    document.querySelectorAll(".hub-pill[data-lat]").forEach(btn => btn.addEventListener("click", () => {
        document.querySelectorAll(".hub-pill").forEach(b => b.classList.toggle("active", b === btn));
        setCenter(Number(btn.dataset.lat), Number(btn.dataset.lng), true);
        if (state.view !== "explore") switchView("explore");
        runScan();
    }));

    $("locateBtn").addEventListener("click", () => {
        const btn = $("locateBtn");
        if (!navigator.geolocation) { btn.textContent = "📍 不支援定位"; return; }
        btn.textContent = "📍 定位中…";
        navigator.geolocation.getCurrentPosition((pos) => {
            btn.textContent = "📍 我的位置";
            document.querySelectorAll(".hub-pill").forEach(b => b.classList.toggle("active", b === btn));
            setCenter(pos.coords.latitude, pos.coords.longitude, true);
            if (state.view !== "explore") switchView("explore");
            runScan();
        }, () => {
            btn.textContent = "📍 無法定位";
            setTimeout(() => { btn.textContent = "📍 我的位置"; }, 2500);
        }, { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 });
    });

    document.querySelectorAll("#typeChips .chip").forEach(chip => chip.addEventListener("click", () => {
        state.type = chip.dataset.type;
        document.querySelectorAll("#typeChips .chip").forEach(c => c.classList.toggle("active", c === chip));
        runScan();
    }));
    document.querySelectorAll("[data-flag], #openNow, #sortSelect").forEach(x => x.addEventListener("change", runScan));
    $("openNow").addEventListener("change", () => { $("openHint").hidden = !$("openNow").checked; });

    let timer;
    $("keywordInput").addEventListener("input", () => {
        clearTimeout(timer);
        timer = setTimeout(() => (state.view === "explore" ? runScan() : renderFavorites()), 250);
    });

    document.querySelectorAll(".nav-item").forEach(a => a.addEventListener("click", (e) => {
        e.preventDefault(); switchView(a.dataset.view);
    }));
    $("logoLink").addEventListener("click", (e) => { e.preventDefault(); switchView("explore"); });
    $("moreBtn").addEventListener("click", () => appendCards(currentList()));

    $("closeSimilarBtn").addEventListener("click", closeSimilar);
    $("similarModal").addEventListener("click", (e) => { if (e.target.id === "similarModal") closeSimilar(); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeSimilar(); });
}

function updateFooter() {
    const i = state.index;
    const el = $("statusText");
    el.replaceChildren();
    el.append(`資料：© `);
    const a = document.createElement("a");
    a.href = "https://www.openstreetmap.org/copyright"; a.target = "_blank"; a.rel = "noopener noreferrer";
    a.textContent = "OpenStreetMap 貢獻者";
    el.append(a, `（ODbL）｜更新於 ${i.asOf}｜全台 ${i.count.toLocaleString("zh-TW")} 家`);
}

async function main() {
    syncFavCount();
    initMap();
    bindEvents();
    if (location.hash === "#favorites") switchView("favorites");
    try {
        await loadIndex();
    } catch (err) {
        console.error(err);
        $("statusText").textContent = "資料載入失敗，請稍後重新整理。";
        showMessage("資料載入失敗", "請稍後重新整理。");
        return;
    }
    updateFooter();
    if (state.view === "explore") runScan();
}

main();
