import { test } from "node:test";
import assert from "node:assert/strict";
import { parseHours, isOpenAt, describeHours, taipeiClock } from "../web/hours.js";

// 台北時間 → Date（UTC+8，台灣沒有日光節約）
const tpe = (iso) => new Date(`${iso}+08:00`);
// 2026-12-14 是週一
const MON_NOON = tpe("2026-12-14T12:00:00");
const MON_2230 = tpe("2026-12-14T22:30:00");
const TUE_0130 = tpe("2026-12-15T01:30:00");
const SAT_2130 = tpe("2026-12-19T21:30:00");

test("平日與週末不同時段", () => {
    const h = "Mo-Fr 11:00-21:00; Sa,Su 11:00-22:00";
    assert.equal(isOpenAt(h, MON_NOON), true);
    assert.equal(isOpenAt(h, MON_2230), false);
    assert.equal(isOpenAt(h, SAT_2130), true);
});

test("一天兩段，中間休息", () => {
    const h = "Mo-Su 11:00-14:00,17:00-21:00";
    assert.equal(isOpenAt(h, tpe("2026-12-14T15:00:00")), false);
    assert.equal(isOpenAt(h, tpe("2026-12-14T17:00:00")), true);
    assert.equal(isOpenAt(h, tpe("2026-12-14T21:00:00")), false, "結束那一分鐘已經關門");
});

test("跨午夜的宵夜店", () => {
    const h = "Mo-Su 18:00-02:00";
    assert.equal(isOpenAt(h, MON_2230), true);
    assert.equal(isOpenAt(h, TUE_0130), true, "前一天延續過來");
    assert.equal(isOpenAt(h, tpe("2026-12-15T03:00:00")), false);
});

test("公休日與規則覆蓋", () => {
    const h = "Mo-Su 10:00-20:00; Mo off";
    assert.equal(isOpenAt(h, MON_NOON), false);
    assert.equal(isOpenAt(h, tpe("2026-12-15T12:00:00")), true);
});

test("沒寫星期就是每天；24/7；範圍可以跨週末", () => {
    assert.equal(isOpenAt("07:00-10:30", MON_NOON), false);
    assert.equal(isOpenAt("07:00-10:30", tpe("2026-12-17T08:00:00")), true);
    assert.equal(isOpenAt("24/7", TUE_0130), true);
    const fri_sun = parseHours("Fr-Su 10:00-12:00");
    assert.deepEqual(fri_sun.map(d => d.length), [0, 0, 0, 0, 1, 1, 1]);
});

test("PH 規則略過但不影響其他規則", () => {
    assert.equal(isOpenAt("Mo-Fr,PH 09:00-18:00", MON_NOON), true);
    assert.equal(isOpenAt("Mo-Fr 09:00-18:00; PH off", MON_NOON), true);
});

test("逗號接的附加規則是疊加，星期之間的空白也接受", () => {
    const h = "Mo-Fr 11:00-14:00, Sa, Su 17:00-22:00";
    assert.equal(isOpenAt(h, MON_NOON), true);
    assert.equal(isOpenAt(h, SAT_2130), true);
    assert.equal(isOpenAt(h, tpe("2026-12-19T12:00:00")), false, "週六中午沒開");
    // 附加規則不會蓋掉前面的時段
    const both = parseHours("Mo-Su 12:00-15:00, Mo-Sa 18:00-20:00");
    assert.deepEqual(both[0], [[720, 900], [1080, 1200]]);
    assert.deepEqual(both[6], [[720, 900]]);
    // 星期選擇裡的逗號不能被當成規則分隔
    const mixed = parseHours("Mo,We-Su 11:30-15:30,17:00-21:30,Tu 11:30-14:30");
    assert.deepEqual(mixed.map(d => d.length), [2, 1, 2, 2, 2, 2, 2]);
    assert.equal(isOpenAt("Mo-Sa 07:00-20:00, Su off", tpe("2026-12-20T12:00:00")), false);
});

test("時間前後的空白、只有備註的規則", () => {
    assert.equal(isOpenAt("11:00 - 21:30", MON_NOON), true);
    assert.equal(isOpenAt("18:00 - 02:00", TUE_0130), true);
    assert.equal(isOpenAt('11:00-22:00; "L.O.21:00"', MON_NOON), true);
});

test("看不懂就回傳 null，不要猜", () => {
    for (const h of ["", "Jan-Mar Mo-Fr 10:00-18:00", "sunrise-sunset", "11:00+", "依現場公告", "Mo-Fr", undefined]) {
        assert.equal(isOpenAt(h, MON_NOON), null, String(h));
    }
});

test("中文顯示：把 OSM 寫法換成看得懂的字", () => {
    assert.equal(describeHours("Mo-Su 11:00-22:00"), "每天 11:00–22:00");
    assert.equal(describeHours("11:00-15:30, 17:00-20:30"), "每天 11:00–15:30、17:00–20:30");
    assert.equal(describeHours("24/7"), "24 小時營業");
    assert.equal(describeHours("Mo-Fr 11:00-21:00; Sa,Su 11:00-22:00"), "週一至週五 11:00–21:00；週六、週日 11:00–22:00");
    assert.equal(describeHours("Mo-Sa 11:30-14:30,17:00-21:00; Su off"), "週一至週六 11:30–14:30、17:00–21:00；週日 公休");
    assert.equal(describeHours("09:00-13:30,16:00-20:30; We off"), "週一、週二、週四至週日 09:00–13:30、16:00–20:30；週三 公休");
    assert.equal(describeHours("Mo-Su 18:00-02:00"), "每天 18:00–02:00");
    assert.equal(describeHours("Mo-Fr 07:00-13:30,16:30-24:00"), "週一至週五 07:00–13:30、16:30–24:00；週六、週日 公休");
});

test("中文顯示：看不懂就回傳 null，讓畫面照原文顯示", () => {
    assert.equal(describeHours("sunrise-sunset"), null);
    assert.equal(describeHours("Jan-Mar 10:00-18:00"), null);
    assert.equal(describeHours(""), null);
});

test("判斷很多家店時可以共用同一個算好的時間", () => {
    const now = taipeiClock(MON_NOON);
    assert.deepEqual(now, { day: 0, min: 720 });
    assert.equal(isOpenAt("Mo-Fr 11:00-21:00", now), true);
    assert.equal(isOpenAt("Sa,Su 11:00-21:00", now), false);
    assert.deepEqual(taipeiClock(tpe("2026-12-20T23:59:00")), { day: 6, min: 1439 });
});
