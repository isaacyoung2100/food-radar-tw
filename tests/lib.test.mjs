import { test } from "node:test";
import assert from "node:assert/strict";
import {
    tileKeysFor, filterPlaces, sortPlaces, groupByCategory, similarPlaces, osmUrl, safeUrl, haversineKm,
    mapsUrl, phoneLinks, nearest,
} from "../web/lib.js";

const NOON_MON = new Date("2026-12-14T12:00:00+08:00");
const P = (o) => ({ category: "綜合美食", type: "餐廳", ...o });
const pool = [
    P({ id: "n1", name: "近的拉麵", lat: 25.0420, lng: 121.5440, category: "日式", cuisine: ["拉麵"], traits: ["拉麵"], hours: "Mo-Su 11:00-21:00", flags: ["veg"] }),
    P({ id: "n2", name: "遠一點的拉麵", lat: 25.0500, lng: 121.5440, category: "日式", cuisine: ["拉麵"], traits: ["拉麵"], hours: "Mo-Su 17:00-23:00" }),
    P({ id: "n3", name: "咖啡", lat: 25.0425, lng: 121.5445, category: "咖啡廳", type: "咖啡廳", address: "忠孝東路" }),
    P({ id: "w4", name: "很遠的店", lat: 24.15, lng: 120.66 }),
];
const base = { lat: 25.0418, lng: 121.5440, radius: 2, now: NOON_MON };

test("方格：只回傳資料裡有的、圓有碰到的", () => {
    // 25.0418 * 50 = 1252.09、121.5440 * 50 = 6077.2
    const tiles = { "1252_6077": 3, "1252_6076": 1, "1207_6033": 9 };
    assert.deepEqual(tileKeysFor(25.0418, 121.5440, 0.3, tiles).sort(), ["1252_6077"]);
    // 離西邊界 0.004° ≈ 400 公尺，半徑 1 公里會碰到西邊那格
    assert.deepEqual(tileKeysFor(25.0418, 121.5440, 1, tiles).sort(), ["1252_6076", "1252_6077"]);
});

test("距離、種類、旗標、關鍵字篩選", () => {
    assert.deepEqual(filterPlaces(pool, base).map(r => r.id).sort(), ["n1", "n2", "n3"]);
    assert.deepEqual(filterPlaces(pool, { ...base, type: "咖啡廳" }).map(r => r.id), ["n3"]);
    assert.deepEqual(filterPlaces(pool, { ...base, flags: ["veg"] }).map(r => r.id), ["n1"]);
    assert.deepEqual(filterPlaces(pool, { ...base, keyword: "忠孝" }).map(r => r.id), ["n3"]);
    assert.deepEqual(filterPlaces(pool, { ...base, keyword: "拉麵" }).map(r => r.id).sort(), ["n1", "n2"]);
});

test("營業中：沒寫營業時間的店不算營業中", () => {
    const all = filterPlaces(pool, base);
    assert.equal(all.find(r => r.id === "n1").open, true);
    assert.equal(all.find(r => r.id === "n2").open, false);
    assert.equal(all.find(r => r.id === "n3").open, null);
    assert.deepEqual(filterPlaces(pool, { ...base, openNow: true }).map(r => r.id), ["n1"]);
});

test("排序：距離；按讚優先；不想看的排最後", () => {
    const list = filterPlaces(pool, base);
    assert.deepEqual(sortPlaces(list, "distance").map(r => r.id), ["n1", "n3", "n2"]);
    assert.deepEqual(sortPlaces(list, "liked", { n2: 1 }).map(r => r.id), ["n2", "n1", "n3"]);
    assert.deepEqual(sortPlaces(list, "distance", { n1: -1 }).map(r => r.id), ["n3", "n2", "n1"]);
    assert.deepEqual(sortPlaces(list, "info").map(r => r.id)[0], "n1");
});

test("依分類分組，順序固定", () => {
    const g = groupByCategory(filterPlaces(pool, base));
    assert.deepEqual(g.map(x => x.category), ["日式", "咖啡廳"]);
});

test("找相似：同分類、料理相同，附近優先，不含自己", () => {
    const s = similarPlaces(pool[0], pool);
    assert.deepEqual(s.map(r => r.id), ["n2"]);
    assert.match(s[0].reason, /同為日式/);
    assert.match(s[0].reason, /拉麵/);
});

test("連結：OSM 物件網址、只放行 http(s)", () => {
    assert.equal(osmUrl("n123"), "https://www.openstreetmap.org/node/123");
    assert.equal(osmUrl("w9"), "https://www.openstreetmap.org/way/9");
    assert.equal(safeUrl("example.com/menu"), "https://example.com/menu");
    assert.equal(safeUrl("http://a.tw"), "http://a.tw/");
    assert.equal(safeUrl("javascript:alert(1)"), "");
    assert.equal(safeUrl(""), "");
});

test("距離計算大致正確（台北到台中約 130 公里）", () => {
    const d = haversineKm(25.0418, 121.5440, 24.15, 120.66);
    assert.ok(d > 125 && d < 140, String(d));
});

test("搜尋：不分台／臺、全形半形；空白隔開的詞要全部符合", () => {
    const shops = [
        P({ id: "a", name: "臺北牛肉麵", lat: 25.0420, lng: 121.5440, address: "臺北市大安區" }),
        P({ id: "b", name: "台北拉麵", lat: 25.0421, lng: 121.5440, cuisine: ["拉麵"] }),
        P({ id: "c", name: "ＡＢＣ咖啡", lat: 25.0422, lng: 121.5440 }),
    ];
    const find = (keyword) => filterPlaces(shops, { ...base, keyword }).map(r => r.id).sort();
    assert.deepEqual(find("台北"), ["a", "b"]);
    assert.deepEqual(find("臺北"), ["a", "b"]);
    assert.deepEqual(find("abc"), ["c"]);
    assert.deepEqual(find("台北 拉麵"), ["b"]);
    assert.deepEqual(find("  "), ["a", "b", "c"]);
});

test("Google 地圖連結：沒地址的店用座標限定在附近，才不會開到別家分店", () => {
    const withAddr = mapsUrl({ name: "八方雲集", address: "臺北市忠孝東路1號", lat: 25.04, lng: 121.54 });
    assert.equal(new URL(withAddr).searchParams.get("query"), "八方雲集 臺北市忠孝東路1號");
    const noAddr = mapsUrl({ name: "八方雲集 A&B", lat: 25.0418, lng: 121.544 });
    assert.equal(noAddr, `https://www.google.com/maps/search/${encodeURIComponent("八方雲集 A&B")}/@25.0418,121.544,18z`);
});

test("電話：多支號碼拆開、分機不併進撥號連結", () => {
    assert.deepEqual(phoneLinks("+886 2 2771 1234"), [{ text: "+886 2 2771 1234", tel: "tel:+886227711234" }]);
    assert.deepEqual(phoneLinks("+886 4 2222 3333;+886 912 345 678").map(p => p.tel), ["tel:+886422223333", "tel:+886912345678"]);
    assert.deepEqual(phoneLinks("02-2771-1234#120"), [{ text: "02-2771-1234#120", tel: "tel:0227711234" }]);
    assert.deepEqual(phoneLinks("04-22223333 轉645")[0].tel, "tel:0422223333");
    assert.deepEqual(phoneLinks("無"), [{ text: "無", tel: "" }]);
    assert.deepEqual(phoneLinks(undefined), []);
});

test("地圖點數上限：取最近的幾家", () => {
    const list = filterPlaces(pool, base);
    assert.deepEqual(nearest(list, 10).length, 3);
    assert.deepEqual(nearest(list, 2).map(r => r.id), ["n1", "n3"]);
});

test("排序用實際距離，不是四捨五入後的 0.1 公里", () => {
    // 兩家都顯示 0.0 km，但 near 真的比較近
    const two = [
        P({ id: "a-far", name: "遠 40 公尺", lat: 25.04216, lng: 121.5440 }),
        P({ id: "z-near", name: "近 10 公尺", lat: 25.04189, lng: 121.5440 }),
    ];
    assert.deepEqual(sortPlaces(filterPlaces(two, base), "distance").map(r => r.id), ["z-near", "a-far"]);
});
