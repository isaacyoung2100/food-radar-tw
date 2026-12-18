// 解析 OSM 的 opening_hours，判斷「現在有沒有開」。
//
// 只支援最常見的寫法：星期範圍、時段、跨午夜、off、24/7、PH（國定假日，略過不判斷）。
// 看不懂的寫法（月份、日期、日出日落、「11:00+」…）一律回傳 null＝不知道，
// 寧可顯示「未提供」也不要猜錯讓人白跑一趟。

const DAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const TIME = /^(\d{1,2}):(\d{2})$/;

function minutes(t) {
    const m = TIME.exec(t);
    if (!m) return null;
    const v = Number(m[1]) * 60 + Number(m[2]);
    return v <= 48 * 60 ? v : null;
}

function parseDays(sel) {
    const days = new Set();
    for (const part of sel.split(",")) {
        if (part === "PH" || part === "SH") continue;
        const range = part.split("-");
        if (range.length === 1) {
            const i = DAYS.indexOf(part);
            if (i < 0) return null;
            days.add(i);
        } else if (range.length === 2) {
            const a = DAYS.indexOf(range[0]);
            const b = DAYS.indexOf(range[1]);
            if (a < 0 || b < 0) return null;
            for (let i = a; ; i = (i + 1) % 7) { days.add(i); if (i === b) break; }
        } else return null;
    }
    return days;
}

function parseTimes(spec) {
    const spans = [];
    for (const part of spec.split(",")) {
        const [s, e, extra] = part.trim().split("-");
        if (extra !== undefined) return null;
        const a = minutes(s);
        let b = minutes(e);
        if (a === null || b === null) return null;
        if (b <= a) b += 24 * 60; // 18:00-02:00 跨到隔天
        spans.push([a, b]);
    }
    return spans;
}

const DAY_TOKEN = "(?:Mo|Tu|We|Th|Fr|Sa|Su|PH|SH)";
const DAY_SEL = `${DAY_TOKEN}(?:-${DAY_TOKEN})?(?:,${DAY_TOKEN}(?:-${DAY_TOKEN})?)*`;
// 「Sa, Su」→「Sa,Su」：星期之間的逗號後面常被多打一個空白
const DAY_COMMA_SPACE = new RegExp(`(${DAY_TOKEN})\\s*,\\s*(?=${DAY_TOKEN}\\b)`, "g");
// 附加規則的逗號：前面是時間或 off，後面是「星期 + 時間/off」，例如「Mo-Fr 10:00-20:00, Sa 09:00-18:00」
const ADDITIONAL = new RegExp(`(?<=\\d|off|closed)\\s*,\\s*(?=${DAY_SEL}\\s+(?:\\d|off|closed))`);

/** 一條規則 → { days, spans }，看不懂回傳 null */
function parseRule(rule) {
    if (rule === "24/7") return { days: new Set([0, 1, 2, 3, 4, 5, 6]), spans: [[0, 1440]] };
    const m = new RegExp(`^(${DAY_SEL})?\\s*(.*)$`).exec(rule);
    const days = m[1] ? parseDays(m[1]) : new Set([0, 1, 2, 3, 4, 5, 6]);
    if (days === null) return null;
    const body = m[2].trim();
    let spans;
    if (body === "off" || body === "closed") spans = [];
    else if (body === "") return null;
    else spans = parseTimes(body);
    return spans === null ? null : { days, spans };
}

/**
 * 回傳每天（0=週一…6=週日）的營業時段 [[開始分鐘, 結束分鐘], ...]，看不懂回傳 null。
 * 依 OSM 規格：分號分隔的規則會覆蓋前面同一天的設定；逗號分隔的附加規則是疊加上去。
 */
export function parseHours(text) {
    if (typeof text !== "string" || !text.trim()) return null;
    const week = Array.from({ length: 7 }, () => []);
    const normalized = text
        .replace(DAY_COMMA_SPACE, "$1,")
        .replace(/(\d)\s+-\s*(\d)|(\d)\s*-\s+(\d)/g, (_, a, b, c, d) => `${a ?? c}-${b ?? d}`); // 「11:00 - 21:30」
    for (const normal of normalized.split(/;|\|\|/)) {
        const parts = normal.trim().split(ADDITIONAL).map(s => s.trim())
            .filter(s => s && !/^"[^"]*"$/.test(s)); // 整條只是引號裡的備註（例如「"L.O.21:00"」）就略過
        for (let i = 0; i < parts.length; i++) {
            const rule = parseRule(parts[i]);
            if (!rule) return null;
            for (const d of rule.days) week[d] = i === 0 ? rule.spans : [...week[d], ...rule.spans];
        }
    }
    return week;
}

/** 台北時間的星期（0=週一）與分鐘 */
function taipeiNow(date) {
    const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: "Asia/Taipei", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(date);
    const get = (t) => parts.find(p => p.type === t).value;
    const day = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(get("weekday"));
    return { day, min: Number(get("hour")) * 60 + Number(get("minute")) };
}

/** true＝營業中、false＝休息中、null＝不知道 */
export function isOpenAt(text, date = new Date()) {
    const week = parseHours(text);
    if (!week) return null;
    const { day, min } = taipeiNow(date);
    if (week[day].some(([a, b]) => min >= a && min < b)) return true;
    const prev = (day + 6) % 7; // 前一天跨午夜延續過來的時段
    return week[prev].some(([a, b]) => b > 1440 && min + 1440 >= a && min + 1440 < b);
}
