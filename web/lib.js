// 不碰 DOM 的邏輯：方格、距離、篩選、排序、找相似。網站和 Node 測試共用。
import { isOpenAt, taipeiClock } from "./hours.js";

// 與 collector/classifier.py 的 CATEGORIES 一致
export const CATEGORIES_ORDER = ["早餐", "中式", "日式", "韓式", "泰式", "越式", "火鍋", "西式", "咖啡廳", "飲料甜點", "素食", "綜合美食"];

export function haversineKm(lat1, lon1, lat2, lon2) {
    const R = 6371;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(dLat / 2) ** 2 +
        Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** 圓（中心、半徑公里）碰到的方格中，資料裡真的有的那些 */
export function tileKeysFor(lat, lng, radiusKm, tiles, scale = 50) {
    const dLat = radiusKm / 111.32;
    const dLng = radiusKm / (111.32 * Math.cos(lat * Math.PI / 180));
    const keys = [];
    // 與收集器一樣用 floor(值 * scale)，不要用除法，免得邊界上的浮點誤差算出不同的格子
    const y0 = Math.floor((lat - dLat) * scale), y1 = Math.floor((lat + dLat) * scale);
    const x0 = Math.floor((lng - dLng) * scale), x1 = Math.floor((lng + dLng) * scale);
    for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
            const k = `${y}_${x}`;
            if (tiles[k]) keys.push(k);
        }
    }
    return keys;
}

/** 搜尋時不分「台／臺」、全形半形、大小寫 */
export function normalizeText(s) {
    return String(s || "").normalize("NFKC").toLowerCase().replaceAll("臺", "台");
}

/** 搜尋用的文字：店名、英文名、品牌、料理、特色、地址 */
export function haystack(r) {
    return normalizeText([r.name, r.nameEn, r.brand, r.category, r.type, ...(r.cuisine || []), ...(r.traits || []), r.address]
        .filter(Boolean).join(" "));
}

/**
 * filters: { lat, lng, radius, keyword, type, flags: [], openNow, now }
 * 回傳加上 dist（公里，排序用）、distance_km（四捨五入到 0.1，顯示用）與 open（true/false/null）的新物件
 */
export function filterPlaces(pool, f) {
    const words = normalizeText(f.keyword).split(/\s+/).filter(Boolean); // 「台北 拉麵」＝兩個詞都要有
    const clock = taipeiClock(f.now); // 幾萬家店共用同一個「現在」，不要每家重算
    const out = [];
    for (const r of pool) {
        const d = haversineKm(f.lat, f.lng, r.lat, r.lng);
        if (d > f.radius) continue;
        if (f.type && r.type !== f.type) continue;
        if (f.flags?.length && !f.flags.every(x => (r.flags || []).includes(x))) continue;
        if (words.length) {
            const text = haystack(r);
            if (!words.every(w => text.includes(w))) continue;
        }
        const open = r.hours ? isOpenAt(r.hours, clock) : null;
        if (f.openNow && open !== true) continue;
        out.push({ ...r, dist: d, distance_km: Math.round(d * 10) / 10, open });
    }
    return out;
}

/** OSM 上填了多少有用的資訊（給「資訊最完整」排序） */
export function infoScore(r) {
    return ["hours", "address", "phone", "website", "cuisine", "nameEn"].filter(k => r[k] && r[k].length).length
        + (r.flags?.length || 0);
}

/** prefs: { id: 1（讚）| -1（不想看） } */
export function sortPlaces(list, mode, prefs = {}) {
    const pref = r => prefs[r.id] || 0;
    const byDist = (a, b) => a.dist - b.dist || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    const cmp = {
        distance: (a, b) => (pref(a) < 0) - (pref(b) < 0) || byDist(a, b),
        liked: (a, b) => pref(b) - pref(a) || byDist(a, b),
        info: (a, b) => (pref(a) < 0) - (pref(b) < 0) || infoScore(b) - infoScore(a) || byDist(a, b),
    }[mode] || byDist;
    return [...list].sort(cmp);
}

export function groupByCategory(list) {
    const groups = new Map();
    for (const r of list) {
        const c = CATEGORIES_ORDER.includes(r.category) ? r.category : "綜合美食";
        if (!groups.has(c)) groups.set(c, []);
        groups.get(c).push(r);
    }
    return CATEGORIES_ORDER.filter(c => groups.has(c)).map(c => ({ category: c, restaurants: groups.get(c) }));
}

/** 找相似：同分類為主，料理與特色重疊加分，越近越好。只看 maxKm 以內。 */
export function similarPlaces(target, pool, limit = 6, maxKm = 3) {
    const tCuisine = new Set(target.cuisine || []);
    const tTraits = new Set(target.traits || []);
    const scored = [];
    for (const c of pool) {
        if (c.id === target.id || c.name === target.name) continue;
        const sameCat = c.category === target.category;
        const cuisine = (c.cuisine || []).filter(x => tCuisine.has(x));
        const traits = (c.traits || []).filter(x => tTraits.has(x));
        if (!sameCat && !cuisine.length && !traits.length) continue;
        const d = haversineKm(target.lat, target.lng, c.lat, c.lng);
        if (d > maxKm) continue;
        const score = (sameCat ? 2 : 0) + cuisine.length * 1.5 + traits.length - d / 2;
        const reasons = [];
        if (sameCat) reasons.push(`同為${c.category}`);
        reasons.push(...cuisine.slice(0, 2), ...traits.filter(t => !cuisine.includes(t)).slice(0, 1));
        scored.push({ ...c, dist: d, distance_km: Math.round(d * 10) / 10, reason: reasons.join(" · "), _s: score });
    }
    scored.sort((a, b) => b._s - a._s || a.dist - b.dist);
    return scored.slice(0, limit);
}

export function osmUrl(id) {
    const kind = { n: "node", w: "way", r: "relation" }[id[0]];
    return `https://www.openstreetmap.org/${kind}/${id.slice(1)}`;
}

/**
 * 有地址就用「店名 + 地址」搜尋。沒有地址時（OSM 上超過一半的店沒填）只搜店名會找到別家分店
 * ——全台有近千家八方雲集——所以改成在這家店的座標附近搜店名。
 */
export function mapsUrl(r) {
    if (r.address) {
        return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${r.name} ${r.address}`)}`;
    }
    return `https://www.google.com/maps/search/${encodeURIComponent(r.name)}/@${r.lat},${r.lng},18z`;
}

/** 地圖上最多畫幾個點：依距離取最近的 limit 家，順序不保證 */
export function nearest(list, limit) {
    if (list.length <= limit) return list;
    return [...list].sort((a, b) => a.dist - b.dist).slice(0, limit);
}

/**
 * OSM 的電話欄位常一次寫好幾支（用 ; 分開），也可能帶分機。
 * 回傳 [{ text, tel }]：text 照原樣顯示，tel 是可以撥的號碼（去掉分機，分機沒辦法直撥）。
 */
export function phoneLinks(phone) {
    return String(phone || "").split(/[;、]|\s\/\s|,\s/).map(s => s.trim()).filter(Boolean).map(text => {
        const main = text.split(/#|轉|分機|\bext\b|\bx\b/i)[0];
        const digits = main.replace(/[^\d+]/g, "");
        return { text, tel: digits.length >= 7 ? `tel:${digits}` : "" };
    });
}

/** 只放行 http(s) 網址，擋掉 javascript: 之類 */
export function safeUrl(u) {
    if (!u) return "";
    const s = /^https?:\/\//i.test(u) ? u : `https://${u}`;
    try {
        const url = new URL(s);
        return url.protocol === "http:" || url.protocol === "https:" ? url.href : "";
    } catch { return ""; }
}
