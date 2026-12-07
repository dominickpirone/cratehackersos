// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: light-brown; icon-glyph: magic;
// ============================================================================
//  CRATE HACKERS — Daily Sales Widget   (for the Scriptable iOS app)
// ----------------------------------------------------------------------------
//  Shows the running total of NEW sales today (and this week) pulled live from
//  your Kartra sales-ledger Google Sheet. Built to answer one question at a
//  glance: are the ads actually driving sales / are we at least breaking even?
//
//  HOW TO USE
//   1. Install the free "Scriptable" app from the App Store.
//   2. Open Scriptable, tap the + , paste this whole file in, name it
//      "Crate Hackers Sales".
//   3. Long-press your home screen -> + -> Scriptable -> pick a Small or
//      Medium widget -> add it -> long-press the widget -> Edit Widget ->
//      Script: "Crate Hackers Sales".
//   That's it. It refreshes itself through the day.
//
//  OPTIONAL — see if you're breaking even on ads:
//   Set DAILY_AD_SPEND below to your average daily ad spend. The widget will
//   show green when today's sales are above spend, red when below, plus ROAS.
// ============================================================================

// ----------------------------- CONFIG ---------------------------------------
const SHEET_ID  = "1nsgP56EOuIkxynvCK0Qn7XuqRk8Bm4aRgMl3JExNGec"; // your sales ledger
const GID       = "0";          // first tab
const DAILY_AD_SPEND = 0;       // <-- set to e.g. 500 to see break-even vs ads. 0 = off.
const WEEK_STARTS_MONDAY = true;// "this week" runs Mon -> today (false = Sun -> today)
const PRODUCT_FILTER = null;    // null = ALL Crate Hackers products. Or e.g. /crate hackers/i
const TIME_ZONE = "America/New_York"; // ledger dates are ET ("event_date_et")
// ----------------------------------------------------------------------------

const CSV_URL = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=csv&gid=${GID}`;
const SHEET_URL = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit`;

// Brand-ish palette (dark card, green = good, red = under spend)
const C = {
  bg1: new Color("#0e1116"),
  bg2: new Color("#171c25"),
  ink: new Color("#ffffff"),
  dim: new Color("#8b95a7"),
  good: new Color("#22c55e"),
  bad:  new Color("#ef4444"),
  accent: new Color("#38bdf8"),
};

// ----------------------------- DATA -----------------------------------------
async function getRows() {
  const req = new Request(CSV_URL);
  req.timeoutInterval = 20;
  const text = await req.loadString();
  return parseCSV(text);
}

// Minimal RFC-4180-ish CSV parser (handles quoted fields w/ commas like "1,200").
function parseCSV(text) {
  const rows = [];
  let field = "", row = [], inQ = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQ = false;
      } else field += ch;
    } else {
      if (ch === '"') inQ = true;
      else if (ch === ",") { row.push(field); field = ""; }
      else if (ch === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
      else if (ch === "\r") { /* skip */ }
      else field += ch;
    }
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows;
}

// ----------------------------- DATES (ET) -----------------------------------
function etDateStr(date) {
  // en-CA formats as YYYY-MM-DD
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit",
  }).format(date);
}
function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
}
function weekStart(dateStr) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Sun..6=Sat
  const back = WEEK_STARTS_MONDAY ? (dow === 0 ? 6 : dow - 1) : dow;
  return addDays(dateStr, -back);
}

// ----------------------------- AGGREGATE ------------------------------------
function aggregate(rows) {
  const now = new Date();
  const today = etDateStr(now);
  const yday = addDays(today, -1);
  const wkStart = weekStart(today);

  // header -> column index map
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const ix = (name) => header.indexOf(name);
  const cType = ix("event_type");
  const cDate = ix("event_date_et");
  const cProd = ix("product_name");
  const cAmt  = ix("amount");

  const blank = () => ({ rev: 0, n: 0 });
  const out = { today: blank(), yday: blank(), week: blank() };

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row || row.length <= cAmt) continue;
    if ((row[cType] || "").trim().toLowerCase() !== "sale") continue;
    if (PRODUCT_FILTER && !PRODUCT_FILTER.test(row[cProd] || "")) continue;

    const amt = parseFloat(String(row[cAmt] || "").replace(/[^0-9.\-]/g, ""));
    if (!(amt > 0)) continue; // skip $0 comps / test rows (matches funnel logic)

    const day = (row[cDate] || "").slice(0, 10);
    if (day === today) { out.today.rev += amt; out.today.n++; }
    if (day === yday)  { out.yday.rev  += amt; out.yday.n++; }
    if (day >= wkStart && day <= today) { out.week.rev += amt; out.week.n++; }
  }
  out.asOf = now;
  out.weekStart = wkStart;
  return out;
}

// ----------------------------- CACHE (offline) ------------------------------
function cachePath() {
  const fm = FileManager.local();
  return fm.joinPath(fm.cacheDirectory(), "ch_sales_cache.json");
}
function saveCache(data) {
  try {
    const fm = FileManager.local();
    const payload = { ...data, asOf: data.asOf.toISOString() };
    fm.writeString(cachePath(), JSON.stringify(payload));
  } catch (e) {}
}
function loadCache() {
  try {
    const fm = FileManager.local();
    const p = cachePath();
    if (!fm.fileExists(p)) return null;
    const d = JSON.parse(fm.readString(p));
    d.asOf = new Date(d.asOf);
    return d;
  } catch (e) { return null; }
}

// ----------------------------- FORMAT ---------------------------------------
function money(n, cents = false) {
  return "$" + n.toLocaleString("en-US", {
    minimumFractionDigits: cents ? 2 : 0,
    maximumFractionDigits: cents ? 2 : 0,
  });
}
function timeStr(d) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: TIME_ZONE, hour: "numeric", minute: "2-digit",
  }).format(d);
}

// ----------------------------- WIDGET UI ------------------------------------
function bg(w) {
  const g = new LinearGradient();
  g.colors = [C.bg1, C.bg2];
  g.locations = [0, 1];
  w.backgroundGradient = g;
}
function addAdLine(stack, revToday) {
  if (!(DAILY_AD_SPEND > 0)) return;
  const net = revToday - DAILY_AD_SPEND;
  const roas = DAILY_AD_SPEND ? revToday / DAILY_AD_SPEND : 0;
  const up = net >= 0;
  const line = stack.addText(
    `${up ? "▲" : "▼"} ${money(Math.abs(net))} ${up ? "over" : "under"} ad spend · ${roas.toFixed(1)}x`
  );
  line.font = Font.semiboldSystemFont(11);
  line.textColor = up ? C.good : C.bad;
  line.lineLimit = 1;
}

function buildSmall(w, d) {
  bg(w);
  w.setPadding(14, 16, 14, 16);

  const head = w.addText("CRATE HACKERS");
  head.font = Font.semiboldSystemFont(9);
  head.textColor = C.accent;
  w.addSpacer(2);
  const sub = w.addText("Sales today");
  sub.font = Font.regularSystemFont(11);
  sub.textColor = C.dim;

  w.addSpacer(6);
  const big = w.addText(money(d.today.rev));
  big.font = Font.boldSystemFont(34);
  big.textColor = C.ink;
  big.minimumScaleFactor = 0.5;
  big.lineLimit = 1;

  const cnt = w.addText(`${d.today.n} ${d.today.n === 1 ? "sale" : "sales"}`);
  cnt.font = Font.mediumSystemFont(13);
  cnt.textColor = C.ink;

  w.addSpacer(4);
  addAdLine(w, d.today.rev);

  w.addSpacer();
  const foot = w.addText(`Wk ${money(d.week.rev)} · ${timeStr(d.asOf)}`);
  foot.font = Font.regularSystemFont(9);
  foot.textColor = C.dim;
  foot.lineLimit = 1;
}

function metricColumn(parent, label, rev, n, sublabel) {
  const col = parent.addStack();
  col.layoutVertically();

  const l = col.addText(label);
  l.font = Font.semiboldSystemFont(10);
  l.textColor = C.accent;
  col.addSpacer(4);

  const v = col.addText(money(rev));
  v.font = Font.boldSystemFont(30);
  v.textColor = C.ink;
  v.minimumScaleFactor = 0.5;
  v.lineLimit = 1;

  const c = col.addText(`${n} ${n === 1 ? "sale" : "sales"}${sublabel ? "  ·  " + sublabel : ""}`);
  c.font = Font.mediumSystemFont(12);
  c.textColor = C.dim;
  c.lineLimit = 1;
  return col;
}

function buildMedium(w, d) {
  bg(w);
  w.setPadding(16, 18, 16, 18);

  const top = w.addStack();
  const title = top.addText("CRATE HACKERS — NEW SALES");
  title.font = Font.semiboldSystemFont(10);
  title.textColor = C.accent;
  top.addSpacer();
  const t = top.addText(timeStr(d.asOf));
  t.font = Font.regularSystemFont(10);
  t.textColor = C.dim;

  w.addSpacer(10);

  const cols = w.addStack();
  cols.layoutHorizontally();
  cols.centerAlignContent();

  const ydDelta = d.yday.rev > 0
    ? `vs $${Math.round(d.yday.rev).toLocaleString("en-US")} yest`
    : "";
  metricColumn(cols, "TODAY", d.today.rev, d.today.n, ydDelta);
  cols.addSpacer();
  metricColumn(cols, WEEK_STARTS_MONDAY ? "THIS WEEK (Mon→)" : "THIS WEEK", d.week.rev, d.week.n, "");

  w.addSpacer(8);
  addAdLine(w, d.today.rev);

  w.addSpacer();
  const foot = w.addText(
    DAILY_AD_SPEND > 0
      ? `Live from Kartra ledger · ad spend ${money(DAILY_AD_SPEND)}/day`
      : "Live from Kartra sales ledger · tap to open sheet"
  );
  foot.font = Font.regularSystemFont(9);
  foot.textColor = C.dim;
  foot.lineLimit = 1;
}

function buildError(w, msg, cached) {
  bg(w);
  w.setPadding(14, 16, 14, 16);
  const h = w.addText("CRATE HACKERS");
  h.font = Font.semiboldSystemFont(9);
  h.textColor = C.accent;
  w.addSpacer(6);
  if (cached) {
    const t = w.addText(money(cached.today.rev));
    t.font = Font.boldSystemFont(30);
    t.textColor = C.ink;
    const c = w.addText(`${cached.today.n} sales (cached)`);
    c.font = Font.mediumSystemFont(12);
    c.textColor = C.dim;
  } else {
    const t = w.addText("Couldn’t load sales");
    t.font = Font.mediumSystemFont(13);
    t.textColor = C.ink;
  }
  w.addSpacer();
  const e = w.addText(String(msg).slice(0, 60));
  e.font = Font.regularSystemFont(9);
  e.textColor = C.dim;
}

// ----------------------------- MAIN -----------------------------------------
async function main() {
  const w = new ListWidget();
  w.url = SHEET_URL; // tap widget -> open the sheet
  const family = config.widgetFamily || "medium";

  let data, err = null;
  try {
    data = aggregate(await getRows());
    saveCache(data);
  } catch (e) {
    err = e;
    data = loadCache();
  }

  if (!data) {
    buildError(w, err || "no data", null);
  } else if (err) {
    buildError(w, err, data);
  } else if (family === "small") {
    buildSmall(w, data);
  } else {
    buildMedium(w, data);
  }

  // Refresh roughly every 15 min (iOS decides final cadence).
  w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);

  if (config.runsInWidget) {
    Script.setWidget(w);
  } else {
    // Preview when run inside the app
    if (family === "small") await w.presentSmall();
    else await w.presentMedium();
  }
  Script.complete();
}

await main();
