const IS_LOCAL_SERVER = ["127.0.0.1", "localhost"].includes(location.hostname) && location.protocol.startsWith("http");
const API_URL = (IS_LOCAL_SERVER && !window.EMBEDDED_SNAPSHOT) ? `${location.origin}/api` : null;
const CATEGORIES_ORDER = ["日式", "中式", "泰式", "韓式", "火鍋", "西式", "咖啡廳", "綜合美食"];
const FAV_STORAGE_KEY = "food_radar_favorites_v1";
const Q_STORAGE_KEY = "food_radar_qtable_v1";

let currentCategories = [];
let allLoadedRestaurants = [];
let chartInstances = [];
let map, marker, circle, resultMarkersLayer;
let activeView = "explore";
let activeCategory = "";
let activeSimilarTarget = null;
let lastMeta = null;

// 預設中心點 (台北 101)
let selectedLat = 25.0339;
let selectedLng = 121.5644;
let currentRadiusKm = 5;

const fmtTime = new Intl.DateTimeFormat("zh-TW", {
    timeZone: "Asia/Taipei",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
});

// ---- Local Storage helpers (Favorites & Offline RL Q-table) ----
function getFavorites() {
    try { return JSON.parse(localStorage.getItem(FAV_STORAGE_KEY) || "[]"); }
    catch { return []; }
}

function saveFavorites(list) {
    localStorage.setItem(FAV_STORAGE_KEY, JSON.stringify(list));
    document.getElementById("favCount").textContent = list.length;
}

function isFavorited(id) {
    return getFavorites().some(item => item.id === id);
}

function toggleFavorite(rest) {
    const list = getFavorites();
    const idx = list.findIndex(item => item.id === rest.id);
    if (idx >= 0) list.splice(idx, 1);
    else list.unshift(rest);
    saveFavorites(list);
    if (activeView === "favorites") renderFavoritesView();
}

function getLocalQTable() {
    try { return JSON.parse(localStorage.getItem(Q_STORAGE_KEY) || "{}"); }
    catch { return {}; }
}

function updateLocalQ(id, liked) {
    const table = getLocalQTable();
    const cur = typeof table[id] === "number" ? table[id] : 5.0;
    const target = liked ? 10.0 : 0.0;
    const next = Math.round(Math.max(0, Math.min(10, cur + 0.25 * (target - cur))) * 100) / 100;
    table[id] = next;
    localStorage.setItem(Q_STORAGE_KEY, JSON.stringify(table));
    return next;
}

// ---- Math helpers (Client-side Haversine & Hybrid Cosine Similarity) ----
function haversineKm(lat1, lon1, lat2, lon2) {
    const R = 6371;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(dLat / 2) ** 2 +
        Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function featureVector(f = {}) {
    return [f.cp_value ?? 7, f.taste ?? 7, f.service ?? 7, f.environment ?? 7, f.waiting_time ?? 6];
}

function cosineSim(v1, v2) {
    let dot = 0, n1 = 0, n2 = 0;
    for (let i = 0; i < v1.length; i++) {
        dot += v1[i] * v2[i];
        n1 += v1[i] * v1[i];
        n2 += v2[i] * v2[i];
    }
    return n1 && n2 ? dot / (Math.sqrt(n1) * Math.sqrt(n2)) : 0;
}

function computeLocalSimilar(target, pool, lessWaitingOnly = false, limit = 5) {
    const tVec = featureVector(target.features);
    const tTraits = new Set(target.traits || []);
    const tWait = target.features?.waiting_time ?? 5;
    const scored = [];

    for (const cand of pool) {
        if (cand.id === target.id || cand.name === target.name) continue;
        const cWait = cand.features?.waiting_time ?? 5;
        if (lessWaitingOnly && cWait <= tWait) continue;

        const sameCat = cand.category === target.category;
        const shared = (cand.traits || []).filter(t => tTraits.has(t));
        if (!sameCat && !shared.length) continue;

        const rawCos = cosineSim(tVec, featureVector(cand.features));
        const scaledVec = Math.max(0, Math.min(1, (rawCos - 0.85) / 0.15));
        const textScore = (sameCat ? 0.55 : 0) + Math.min(0.45, 0.22 * shared.length);
        const dist = haversineKm(target.lat, target.lng, cand.lat, cand.lng);
        const proxBonus = dist <= 3 ? 0.08 : dist <= 8 ? 0.04 : 0;
        const finalScore = Math.min(0.99, 0.58 * scaledVec + 0.42 * textScore + proxBonus);

        const reasons = [];
        if (sameCat) reasons.push(cand.category);
        reasons.push(...shared.slice(0, 2));
        const betterWaiting = cWait > tWait;
        if (betterWaiting) reasons.push("更免排隊");

        scored.push({
            ...cand,
            distance_km: Math.round(dist * 10) / 10,
            similarity: Math.round(finalScore * 100),
            better_waiting: betterWaiting,
            reason: reasons.length ? reasons.join(" · ") : "五維評價特徵相近",
            _score: finalScore,
        });
    }
    scored.sort((a, b) => b._score - a._score || a.distance_km - b.distance_km);
    return scored.slice(0, limit);
}

// ---- Offline Snapshot Scan ----
function scanFromEmbeddedSnapshot({ minRating, minReviews, requireBlogger, lat, lng, radius, q }) {
    const snap = window.EMBEDDED_SNAPSHOT;
    if (!snap || !Array.isArray(snap.restaurants)) return null;
    const qTable = getLocalQTable();
    const kw = (q || "").trim().toLowerCase();
    const grouped = new Map(CATEGORIES_ORDER.map(c => [c, []]));
    let matchedCount = 0;

    for (const r of snap.restaurants) {
        const dist = haversineKm(lat, lng, r.lat, r.lng);
        if (dist > radius) continue;
        if (r.rating < minRating || r.review_count < minReviews) continue;
        if (requireBlogger && !(r.bloggers && r.bloggers.length)) continue;
        if (kw) {
            const hay = `${r.name} ${r.category} ${(r.traits || []).join(" ")}`.toLowerCase();
            if (!hay.includes(kw)) continue;
        }
        const cat = grouped.has(r.category) ? r.category : "綜合美食";
        grouped.get(cat).push({
            ...r,
            distance_km: Math.round(dist * 10) / 10,
            q_value: typeof qTable[r.id] === "number" ? qTable[r.id] : 5.0,
        });
        matchedCount++;
    }

    const categories = [];
    for (const [cat, list] of grouped.entries()) {
        if (!list.length) continue;
        list.sort((a, b) => b.q_value - a.q_value || b.rating - a.rating || a.distance_km - b.distance_km);
        categories.push({ category: cat, restaurants: list });
    }

    return {
        meta: {
            checkedAt: snap.checkedAt,
            asOf: snap.asOf,
            source: snap.source,
            mode: "standalone",
            totalSnapshot: snap.restaurants.length,
            matchedCount,
        },
        categories,
    };
}

// ---- Map & Initialization ----
document.addEventListener("DOMContentLoaded", () => {
    saveFavorites(getFavorites());

    map = L.map("mainMap").setView([selectedLat, selectedLng], 13);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: "&copy; OpenStreetMap contributors",
    }).addTo(map);

    marker = L.marker([selectedLat, selectedLng]).addTo(map).bindPopup("搜尋中心點");
    circle = L.circle([selectedLat, selectedLng], {
        color: "#1f5c43",
        fillColor: "#1f5c43",
        fillOpacity: 0.08,
        weight: 1.5,
        radius: currentRadiusKm * 1000,
    }).addTo(map);
    resultMarkersLayer = L.layerGroup().addTo(map);

    map.on("click", e => {
        setCenter(e.latlng.lat, e.latlng.lng, false);
        document.querySelectorAll(".hub-pill").forEach(b => b.classList.remove("active"));
    });

    // Radius slider
    const radiusInput = document.getElementById("searchRadius");
    const radiusLabel = document.getElementById("radiusLabel");
    radiusInput.addEventListener("input", e => {
        currentRadiusKm = Number(e.target.value);
        radiusLabel.textContent = currentRadiusKm;
        circle.setRadius(currentRadiusKm * 1000);
    });

    // City quick-jump pills
    document.querySelectorAll(".hub-pill").forEach(btn => {
        btn.addEventListener("click", () => {
            document.querySelectorAll(".hub-pill").forEach(b => b.classList.remove("active"));
            btn.classList.add("active");
            setCenter(Number(btn.dataset.lat), Number(btn.dataset.lng), true);
            runScan();
        });
    });

    // Keyword search (Enter or debounced input)
    let searchTimer;
    document.getElementById("keywordInput").addEventListener("input", () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => {
            if (activeView === "explore") runScan();
            else renderFavoritesView();
        }, 250);
    });

    // View tabs (#explore / #favorites)
    document.querySelectorAll(".nav-item").forEach(link => {
        link.addEventListener("click", e => {
            e.preventDefault();
            switchView(link.dataset.view);
        });
    });
    document.getElementById("logoLink").addEventListener("click", e => {
        e.preventDefault();
        switchView("explore");
    });

    // Scan button
    document.getElementById("scanBtn").addEventListener("click", runScan);

    // Similar modal events
    document.getElementById("closeSimilarBtn").addEventListener("click", closeSimilarModal);
    document.getElementById("similarModal").addEventListener("click", e => {
        if (e.target.id === "similarModal") closeSimilarModal();
    });
    document.getElementById("lessWaitingToggle").addEventListener("change", () => {
        if (activeSimilarTarget) openSimilarModal(activeSimilarTarget);
    });

    // Auto-run initial scan so users immediately see real data!
    runScan();
});

function setCenter(lat, lng, panMap = true) {
    selectedLat = lat;
    selectedLng = lng;
    marker.setLatLng([lat, lng]);
    circle.setLatLng([lat, lng]);
    if (panMap) map.setView([lat, lng], 13);
}

function switchView(view) {
    activeView = view;
    document.querySelectorAll(".nav-item").forEach(el => {
        el.classList.toggle("active", el.dataset.view === view);
    });
    const filtersPanel = document.getElementById("filtersPanel");
    if (view === "favorites") {
        filtersPanel.classList.add("hidden");
        document.querySelector(".main-layout").classList.add("has-results");
        renderFavoritesView();
        syncMapSize();
    } else {
        filtersPanel.classList.remove("hidden");
        renderCurrentExplore();
        syncMapSize();
    }
}

function syncMapSize() {
    let ticks = 0;
    const timer = setInterval(() => {
        map.invalidateSize();
        if (++ticks > 10) clearInterval(timer);
    }, 50);
}

function updateStatusFooter(meta, offlineWarning = "") {
    const el = document.getElementById("statusText");
    if (!meta) {
        el.textContent = offlineWarning || "尚未載入快照";
        return;
    }
    const stamp = meta.checkedAt ? fmtTime.format(new Date(meta.checkedAt)) : "未知";
    const modeLabel = meta.mode === "standalone"
        ? (location.protocol === "file:" ? "離線單檔快照" : "雲端快照（每週自動更新）")
        : meta.mode === "snapshot+live"
            ? "快照 + 即時補抓"
            : "本機快照（零延遲）";
    el.textContent = `資料核對 ${stamp} ｜ 收錄 ${meta.totalSnapshot || 0} 家 ｜ 模式：${modeLabel}${offlineWarning}`;
}

// ---- Core Scan Flow ----
async function runScan() {
    if (activeView !== "explore") switchView("explore");
    const minRating = Number(document.getElementById("minRating").value) || 0;
    const minReviews = Number(document.getElementById("minReviews").value) || 0;
    const requireBlogger = document.getElementById("requireBlogger").checked;
    const q = document.getElementById("keywordInput").value.trim();

    document.getElementById("loading").classList.remove("hidden");
    document.getElementById("resultContainer").classList.add("hidden");

    let data = null;
    let warning = "";

    if (API_URL) {
        try {
            const params = new URLSearchParams({
                min_rating: minRating,
                min_reviews: minReviews,
                require_blogger: requireBlogger,
                lat: selectedLat,
                lng: selectedLng,
                radius: currentRadiusKm,
                q,
            });
            const res = await fetch(`${API_URL}/scan?${params.toString()}`, { cache: "no-store" });
            if (!res.ok) throw new Error("HTTP " + res.status);
            data = await res.json();
        } catch {
            // Graceful fallback to embedded snapshot if backend is down
            data = scanFromEmbeddedSnapshot({ minRating, minReviews, requireBlogger, lat: selectedLat, lng: selectedLng, radius: currentRadiusKm, q });
            warning = " ｜ 後端未連線，已降級顯示內建快照";
        }
    } else {
        data = scanFromEmbeddedSnapshot({ minRating, minReviews, requireBlogger, lat: selectedLat, lng: selectedLng, radius: currentRadiusKm, q });
    }

    document.getElementById("loading").classList.add("hidden");
    document.getElementById("resultContainer").classList.remove("hidden");

    if (!data) {
        updateStatusFooter(null, "無法連線後端且無內建快照，請先啟動 FastAPI 或執行 build.py");
        document.getElementById("restaurantList").innerHTML = `<div class="empty-state"><h3>無法載入資料</h3><p>請確認 FastAPI 後端已啟動，或直接開啟由 build.py 打包的離線版 dist/index.html。</p></div>`;
        return;
    }

    lastMeta = data.meta;
    currentCategories = data.categories || [];
    allLoadedRestaurants = currentCategories.flatMap(c => c.restaurants);
    updateStatusFooter(lastMeta, warning);

    const pill = document.getElementById("matchedSummary");
    if (allLoadedRestaurants.length > 0) {
        pill.textContent = `找到 ${allLoadedRestaurants.length} 家`;
        pill.classList.remove("hidden");
        document.querySelector(".main-layout").classList.add("has-results");
        syncMapSize();
    } else {
        pill.classList.add("hidden");
    }

    renderCurrentExplore();
}

function renderCurrentExplore() {
    renderTabs();
    const valid = currentCategories.find(c => c.category === activeCategory && c.restaurants.length > 0)
        || currentCategories.find(c => c.restaurants.length > 0);
    if (valid) {
        activeCategory = valid.category;
        renderCategory(valid.category);
    } else {
        clearMapResultMarkers();
        document.getElementById("restaurantList").innerHTML = `<div class="empty-state">
            <h3>這個條件下沒有符合的餐廳</h3>
            <p>目前範圍 ${currentRadiusKm} 公里，試著調大搜尋半徑、放寬星級，或點擊上方城市快速切換。</p>
        </div>`;
    }
}

function renderTabs() {
    const container = document.getElementById("categoriesTabs");
    container.innerHTML = "";
    currentCategories.forEach(catObj => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "cat-tab" + (catObj.category === activeCategory ? " active" : "");
        btn.textContent = `${catObj.category} (${catObj.restaurants.length})`;
        btn.onclick = () => {
            activeCategory = catObj.category;
            renderTabs();
            renderCategory(catObj.category);
        };
        container.appendChild(btn);
    });
}

function clearMapResultMarkers() {
    if (resultMarkersLayer) resultMarkersLayer.clearLayers();
}

function renderRestaurantCards(restaurants, emptyHtml) {
    const listContainer = document.getElementById("restaurantList");
    listContainer.innerHTML = "";
    chartInstances.forEach(c => c.destroy());
    chartInstances = [];
    clearMapResultMarkers();

    if (!restaurants.length) {
        listContainer.innerHTML = emptyHtml;
        return;
    }

    const template = document.getElementById("restaurantTemplate");

    restaurants.forEach((rest, idx) => {
        const clone = template.content.cloneNode(true);
        const cardEl = clone.querySelector(".restaurant-card");

        clone.querySelector(".rank-badge").textContent = `#${idx + 1}`;
        clone.querySelector(".cat-badge").textContent = rest.category || "綜合美食";
        clone.querySelector(".rest-distance-badge").textContent =
            rest.distance_km !== undefined ? `距離 ${rest.distance_km} km` : "";

        const nameEl = clone.querySelector(".rest-name");
        nameEl.textContent = rest.name;
        nameEl.onclick = () => {
            if (rest.lat && rest.lng) {
                map.flyTo([rest.lat, rest.lng], 15, { duration: 0.6 });
            }
        };

        const traitsBox = clone.querySelector(".trait-tags");
        (rest.traits || []).slice(0, 3).forEach(t => {
            const span = document.createElement("span");
            span.className = "trait-tag";
            span.textContent = t;
            traitsBox.appendChild(span);
        });

        const favBtn = clone.querySelector(".btn-fav");
        const syncFavBtn = () => {
            const fav = isFavorited(rest.id);
            favBtn.classList.toggle("active", fav);
            favBtn.textContent = fav ? "♥" : "♡";
        };
        syncFavBtn();
        favBtn.onclick = () => {
            toggleFavorite(rest);
            syncFavBtn();
        };

        clone.querySelector(".google-link").href = rest.url;
        clone.querySelector(".rest-rating").textContent = rest.rating;
        clone.querySelector(".rest-reviews").textContent = Number(rest.review_count).toLocaleString("zh-TW");
        clone.querySelector(".rest-sentiment").textContent = rest.sentiment_score;
        const qValEl = clone.querySelector(".rest-qvalue");
        qValEl.textContent = rest.q_value;

        if (rest.bloggers && rest.bloggers.length > 0) {
            clone.querySelector(".blogger-section").classList.remove("hidden");
            const box = clone.querySelector(".blogger-names");
            rest.bloggers.forEach(b => {
                const a = document.createElement("a");
                a.href = b.url;
                a.target = "_blank";
                a.rel = "noopener noreferrer";
                a.className = "blogger-link";
                a.textContent = `📺 ${b.name}`;
                box.appendChild(a);
            });
        }

        const ul = clone.querySelector(".review-list");
        (rest.reviews || []).forEach(rev => {
            const li = document.createElement("li");
            li.textContent = `「${rev}」`;
            ul.appendChild(li);
        });

        clone.querySelector(".btn-similar").onclick = () => openSimilarModal(rest);
        clone.querySelector(".btn-like").onclick = () => sendFeedback(rest, true, qValEl);
        clone.querySelector(".btn-dislike").onclick = () => sendFeedback(rest, false, qValEl);

        const canvas = clone.querySelector(".radar-chart-canvas");
        const canvasId = `chart_${rest.id}_${idx}_${Date.now()}`;
        canvas.id = canvasId;

        listContainer.appendChild(clone);
        drawRadarChart(canvasId, rest.features || {});

        // Plot pin on map
        if (rest.lat && rest.lng && resultMarkersLayer) {
            L.circleMarker([rest.lat, rest.lng], {
                radius: 6,
                color: "#ffffff",
                weight: 1.5,
                fillColor: "#1f5c43",
                fillOpacity: 0.9,
            }).bindPopup(`<strong>${rest.name}</strong><br>⭐ ${rest.rating} · ${rest.category}`)
              .addTo(resultMarkersLayer);
        }
    });
}

function renderCategory(categoryName) {
    const categoryData = currentCategories.find(c => c.category === categoryName);
    const list = categoryData ? [...categoryData.restaurants].sort((a, b) => b.q_value - a.q_value || b.rating - a.rating) : [];
    renderRestaurantCards(list, `<div class="empty-state"><h3>此分類下沒有符合條件的餐廳</h3></div>`);
}

function renderFavoritesView() {
    document.getElementById("categoriesTabs").innerHTML = "";
    document.getElementById("resultContainer").classList.remove("hidden");
    const kw = document.getElementById("keywordInput").value.trim().toLowerCase();
    const list = getFavorites().filter(r => !kw || r.name.toLowerCase().includes(kw) || (r.category || "").toLowerCase().includes(kw));
    renderRestaurantCards(list, `<div class="empty-state"><h3>尚未收藏任何餐廳</h3><p>在探索清單點擊卡片右上角的 ♡ 即可收藏。</p></div>`);
}

function drawRadarChart(canvasId, features) {
    const el = document.getElementById(canvasId);
    if (!el || typeof Chart === "undefined") return;
    const chart = new Chart(el.getContext("2d"), {
        type: "radar",
        data: {
            labels: ["CP值", "美味度", "服務", "環境", "免排隊"],
            datasets: [{
                data: [
                    features.cp_value ?? 7,
                    features.taste ?? 7,
                    features.service ?? 7,
                    features.environment ?? 7,
                    features.waiting_time ?? 6,
                ],
                fill: true,
                backgroundColor: "rgba(31, 92, 67, 0.16)",
                borderColor: "#1f5c43",
                borderWidth: 2,
                pointBackgroundColor: "#1f5c43",
                pointRadius: 2.5,
            }],
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: {
                r: {
                    angleLines: { color: "rgba(24, 32, 27, 0.06)" },
                    grid: { color: "rgba(24, 32, 27, 0.06)" },
                    suggestedMin: 0,
                    suggestedMax: 10,
                    ticks: { display: false },
                    pointLabels: { font: { size: 11 } },
                },
            },
            plugins: { legend: { display: false } },
        },
    });
    chartInstances.push(chart);
}

// ---- Similar Restaurants Modal ----
async function openSimilarModal(target) {
    activeSimilarTarget = target;
    const modal = document.getElementById("similarModal");
    const listEl = document.getElementById("similarList");
    const lessWaiting = document.getElementById("lessWaitingToggle").checked;

    document.getElementById("similarModalTitle").textContent = `與「${target.name}」相似的好店`;
    modal.classList.remove("hidden");
    listEl.innerHTML = `<p style="color:var(--ink-muted);text-align:center;padding:24px;">正在計算五維特徵相似度...</p>`;

    let similar = [];
    if (API_URL) {
        try {
            const res = await fetch(`${API_URL}/similar?id=${encodeURIComponent(target.id)}&less_waiting_only=${lessWaiting}&limit=5`);
            if (res.ok) {
                const payload = await res.json();
                similar = payload.similar || [];
            }
        } catch { /* fallback below */ }
    }

    if (!similar.length) {
        const pool = window.EMBEDDED_SNAPSHOT?.restaurants || allLoadedRestaurants;
        similar = computeLocalSimilar(target, pool, lessWaiting, 5);
    }

    document.getElementById("similarCount").textContent = `共推薦 ${similar.length} 家`;
    if (!similar.length) {
        listEl.innerHTML = `<div class="empty-state"><h3>目前沒有符合條件的相似好店</h3><p>試著取消勾選「只看更免排隊」。</p></div>`;
        return;
    }

    listEl.innerHTML = "";
    similar.forEach(item => {
        const row = document.createElement("div");
        row.className = "similar-item";
        row.innerHTML = `
            <div>
                <h4>${escapeHtml(item.name)}</h4>
                <div class="similar-meta">
                    <span class="sim-score">相似度 ${item.similarity}%</span>
                    ${item.better_waiting ? '<span class="waiting-badge">免排隊更優</span>' : ''}
                    <span>⭐ ${item.rating}</span>
                    <span>距離 ${item.distance_km} km</span>
                    <span>${escapeHtml(item.reason || "")}</span>
                </div>
            </div>
            <a class="google-link" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">地圖 ↗</a>
        `;
        listEl.appendChild(row);
    });
}

function closeSimilarModal() {
    document.getElementById("similarModal").classList.add("hidden");
    activeSimilarTarget = null;
}

function escapeHtml(str) {
    return String(str ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// ---- RL Feedback ----
async function sendFeedback(rest, liked, qValEl) {
    let newQ = null;
    if (API_URL) {
        try {
            const res = await fetch(`${API_URL}/feedback`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ id: rest.id, liked }),
            });
            if (res.ok) {
                const data = await res.json();
                newQ = data.new_q_value;
            }
        } catch { /* fallback to local */ }
    }
    if (newQ === null) {
        newQ = updateLocalQ(rest.id, liked);
    }
    rest.q_value = newQ;
    qValEl.textContent = newQ;
}
