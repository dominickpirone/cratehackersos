// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: light-brown; icon-glyph: magic;
// ============================================================================
//  CRATE HACKERS — Daily Sales Widget   (for the Scriptable iOS app)
// ----------------------------------------------------------------------------
//  Shows the running total of NEW sales today (and this week) pulled live from
//  your Kartra sales-ledger Google Sheet, next to what Meta + Google ads cost
//  over the same days. Built to answer one question at a glance: are the ads
//  actually driving sales / are we at least breaking even?
//
//  HOW IT COUNTS (so it reconciles with the sheet and with CHOS)
//   - Days are Eastern time, from the sheet's event_date_et column. The
//     event_timestamp column is UTC, so reading that column puts sales made
//     after 7-8 PM ET on the next day.
//   - Revenue and "sales" are paid rows only. $0 rows (free trials, comps) are
//     shown as "+N free", so sales + free = the number of rows for that day.
//   - iOS decides how often widgets refresh, so the widget can lag the sheet.
//     "updated X ago" shows how old the numbers are.
//   - Ad spend comes from CHOS (os.cratehackers.com/api/adspend): Meta live
//     from the Crate Hackers Software ad account (Eastern time), Google pushed
//     hourly by a Google Ads Script (widgets/google-ads-spend.gs.js).
//     "Ads $X · 1.8x" = ad spend for those days and sales ÷ spend. Green when
//     sales cover the spend, red when they don't. All ledger sales count, so
//     the ratio includes sales the ads didn't drive.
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
//  AD SPEND — needs the CHOS ad-spend token in a text file named
//   crate-hackers-sales-token.txt next to this script (Scriptable's iCloud
//   folder). Without it the widget shows sales only.
// ============================================================================

// ----------------------------- CONFIG ---------------------------------------
const SHEET_ID  = "1nsgP56EOuIkxynvCK0Qn7XuqRk8Bm4aRgMl3JExNGec"; // your sales ledger
const GID       = "0";          // first tab
const SPEND_URL = "https://os.cratehackers.com/api/adspend?days=40"; // Meta + Google spend by ET day
const SPEND_TOKEN_FILE = "crate-hackers-sales-token.txt"; // holds the CHOS ad-spend token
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
function shortDay(dateStr) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" })
    .format(new Date(Date.UTC(y, m - 1, d)));
}

// ----------------------------- DATA -----------------------------------------
async function getCSV() {
  const req = new Request(CSV_URL);
  req.timeoutInterval = 20;
  return await req.loadString();
}

// The ad-spend token lives in its own file so this script can be updated by
// copying it over without losing the token.
async function readSpendToken() {
  try {
    const fm = FileManager.iCloud();
    const p = fm.joinPath(fm.documentsDirectory(), SPEND_TOKEN_FILE);
    if (fm.fileExists(p)) {
      await fm.downloadFileFromiCloud(p);
      const t = fm.readString(p).trim();
      if (t) return t;
    }
  } catch (e) {}
  try {
    const fm = FileManager.local();
    const p = fm.joinPath(fm.documentsDirectory(), SPEND_TOKEN_FILE);
    if (fm.fileExists(p)) return fm.readString(p).trim();
  } catch (e) {}
  return "";
}

async function getSpend() {
  const token = await readSpendToken();
  if (!token) return { status: "nosetup" };
  const req = new Request(SPEND_URL);
  req.headers = { Authorization: "Bearer " + token };
  req.timeoutInterval = 20;
  const j = await req.loadJSON();
  // 503 = the server has no ad-spend token configured yet
  if (req.response && req.response.statusCode === 503) return { status: "nosetup" };
  if (!j || !j.ok || !j.days) throw new Error((j && j.error) || "Ad spend didn't load");
  return { ...j, status: "ok" };
}

// Spend over [from, to] (ET days), from the sources that are working.
// null when no source is usable, so the widget never shows a fake $0.
function spendFor(sp, from, to) {
  if (!sp || !sp.days) return null;
  const useMeta = !!(sp.meta && sp.meta.connected && !sp.meta.error);
  const useGoogle = !!(sp.google && sp.google.connected);
  if (!useMeta && !useGoogle) return null;
  let meta = 0, google = 0;
  for (const day in sp.days) {
    if (day < from || day > to) continue;
    if (useMeta) meta += sp.days[day].meta || 0;
    if (useGoogle) google += sp.days[day].google || 0;
  }
  return { meta, google, total: meta + google, useMeta, useGoogle };
}

function spendSummary(d) {
  const sp = d.spend;
  if (!sp || sp.status === "nosetup") return null;
  const yd = addDays(d.day, -1);
  const today = spendFor(sp, d.day, d.day);
  if (!today) return null;
  return { today, yday: spendFor(sp, yd, yd), week: spendFor(sp, d.weekStart, d.day) };
}

// Hours since the Google Ads Script last pushed, if that's longer than it
// should be (it runs hourly). 0 = fine or not connected.
function googleStaleHours(sp) {
  const at = sp && sp.google && sp.google.updatedAt ? Date.parse(sp.google.updatedAt) : NaN;
  if (isNaN(at)) return 0;
  const h = (Date.now() - at) / 3600000;
  return h > 3 ? Math.round(h) : 0;
}

// Totals the ledger in one pass over the CSV text. Rows are never collected
// into an array: widgets get a small memory budget and the ledger grows daily.
// Handles quoted fields (commas, quotes and line breaks inside quotes).
function aggregate(text, now) {
  const today = etDateStr(now);
  const yday = addDays(today, -1);
  const wkStart = weekStart(today);

  const blank = () => ({ rev: 0, n: 0, free: 0 });
  const out = { today: blank(), yday: blank(), week: blank() };

  let cType = -1, cDate = -1, cProd = -1, cAmt = -1, isHeader = true;

  const addRow = (r) => {
    if ((r[cType] || "").trim().toLowerCase() !== "sale") return;
    if (PRODUCT_FILTER && !PRODUCT_FILTER.test(r[cProd] || "")) return;
    const day = (r[cDate] || "").trim().slice(0, 10);
    const amt = parseFloat(String(r[cAmt] || "").replace(/[^0-9.\-]/g, ""));
    const paid = amt > 0; // $0 rows are free trials / comps: tallied, not revenue
    const tally = (b) => { if (paid) { b.rev += amt; b.n++; } else b.free++; };
    if (day === today) tally(out.today);
    if (day === yday) tally(out.yday);
    if (day >= wkStart && day <= today) tally(out.week);
  };

  let field = "", row = [], inQ = false;
  const endRow = () => {
    row.push(field); field = "";
    if (isHeader) {
      const header = row.map((h) => h.trim().toLowerCase());
      cType = header.indexOf("event_type");
      cDate = header.indexOf("event_date_et");
      cProd = header.indexOf("product_name");
      cAmt  = header.indexOf("amount");
      // Fail loudly if the sheet's columns are renamed, instead of showing $0.
      if (cType < 0 || cDate < 0 || cAmt < 0) throw new Error("Sheet columns changed — check event_type / event_date_et / amount");
      isHeader = false;
    } else if (row.length > cAmt) addRow(row);
    row = [];
  };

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
      else if (ch === "\n") endRow();
      else if (ch === "\r") { /* skip */ }
      else field += ch;
    }
  }
  if (field.length || row.length) endRow();
  if (isHeader) throw new Error("The sheet came back empty");

  out.asOf = now;
  out.day = today; // the ET day these totals are for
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
function spendCachePath() {
  const fm = FileManager.local();
  return fm.joinPath(fm.cacheDirectory(), "ch_spend_cache.json");
}
function saveSpendCache(sp) {
  try { FileManager.local().writeString(spendCachePath(), JSON.stringify(sp)); } catch (e) {}
}
function loadSpendCache() {
  try {
    const fm = FileManager.local();
    const p = spendCachePath();
    return fm.fileExists(p) ? JSON.parse(fm.readString(p)) : null;
  } catch (e) { return null; }
}

// ----------------------------- FORMAT ---------------------------------------
function money(n, cents = false) {
  return "$" + n.toLocaleString("en-US", {
    minimumFractionDigits: cents ? 2 : 0,
    maximumFractionDigits: cents ? 2 : 0,
  });
}
function countLine(b) {
  return `${b.n} ${b.n === 1 ? "sale" : "sales"}${b.free ? ` +${b.free} free` : ""}`;
}

// ----------------------------- WIDGET UI ------------------------------------
function bg(w) {
  const g = new LinearGradient();
  g.colors = [C.bg1, C.bg2];
  g.locations = [0, 1];
  w.backgroundGradient = g;
}
// "updated 12 min ago" — the date is drawn by iOS and keeps counting between
// refreshes, so a stale widget is obvious at a glance.
function addUpdated(parent, date, size) {
  const s = parent.addStack();
  s.layoutHorizontally();
  const font = Font.regularSystemFont(size);
  const a = s.addText("updated ");
  a.font = font; a.textColor = C.dim;
  const d = s.addDate(date);
  d.applyRelativeStyle();
  d.font = font; d.textColor = C.dim; d.lineLimit = 1;
  const b = s.addText(" ago");
  b.font = font; b.textColor = C.dim;
  return s;
}
// "Ads $1,310 · 1.8x" — spend for the same days, and sales ÷ spend.
function addAdsLine(stack, rev, sp, size) {
  if (!sp) return;
  const label = sp.useMeta && sp.useGoogle ? "Ads" : sp.useMeta ? "Meta ads" : "Google ads";
  const t = stack.addText(sp.total > 0
    ? `${label} ${money(sp.total)} · ${(rev / sp.total).toFixed(1)}x`
    : `${label} $0`);
  t.font = Font.semiboldSystemFont(size);
  t.textColor = sp.total > 0 ? (rev >= sp.total ? C.good : C.bad) : C.dim;
  t.lineLimit = 1;
  t.minimumScaleFactor = 0.7;
}

function footerText(d, S) {
  const sp = d.spend;
  if (!sp) return d.spendErr ? "Ad spend didn’t load · Kartra ledger · Eastern time" : "Kartra sales ledger · Eastern time";
  if (sp.status === "nosetup") return "Kartra sales ledger · Eastern time · ad spend not set up";
  if (!S) return "Ad spend: no source connected yet · Eastern time";
  const t = S.today, parts = [];
  if (t.useMeta && t.useGoogle) parts.push(`Meta ${money(t.meta)} + Google ${money(t.google)} today`);
  else if (t.useGoogle) parts.push(`Google ${money(t.google)} today · Meta ${sp.meta && sp.meta.error ? "error" : "not connected"}`);
  else parts.push(`Meta ${money(t.meta)} today · Google not connected`);
  if (S.yday && S.yday.total > 0) parts.push(`yest ${(d.yday.rev / S.yday.total).toFixed(1)}x`);
  const stale = googleStaleHours(sp);
  if (stale) parts.push(`Google ${stale}h old`);
  if (sp.status === "cached") parts.push("cached");
  return parts.join(" · ");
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

  const cnt = w.addText(countLine(d.today));
  cnt.font = Font.mediumSystemFont(13);
  cnt.textColor = C.ink;
  cnt.lineLimit = 1;
  cnt.minimumScaleFactor = 0.7;

  const S = spendSummary(d);
  w.addSpacer(4);
  if (S) addAdsLine(w, d.today.rev, S.today, 11);

  w.addSpacer();
  const foot = w.addText(`Wk ${money(d.week.rev)}${S && S.week ? ` · ads ${money(S.week.total)}` : ""}`);
  foot.font = Font.regularSystemFont(9);
  foot.textColor = C.dim;
  foot.lineLimit = 1;
  foot.minimumScaleFactor = 0.8;
  addUpdated(w, d.asOf, 9);
}

function metricColumn(parent, label, b, spend) {
  const col = parent.addStack();
  col.layoutVertically();

  const l = col.addText(label);
  l.font = Font.semiboldSystemFont(10);
  l.textColor = C.accent;
  col.addSpacer(4);

  const v = col.addText(money(b.rev));
  v.font = Font.boldSystemFont(30);
  v.textColor = C.ink;
  v.minimumScaleFactor = 0.5;
  v.lineLimit = 1;

  const c = col.addText(countLine(b));
  c.font = Font.mediumSystemFont(12);
  c.textColor = C.dim;
  c.lineLimit = 1;
  c.minimumScaleFactor = 0.7;
  if (spend) addAdsLine(col, b.rev, spend, 11);
  return col;
}

function buildMedium(w, d) {
  bg(w);
  w.setPadding(16, 18, 16, 18);

  const top = w.addStack();
  const title = top.addText("CRATE HACKERS — SALES VS ADS");
  title.font = Font.semiboldSystemFont(10);
  title.textColor = C.accent;
  top.addSpacer();
  addUpdated(top, d.asOf, 10);

  w.addSpacer(10);

  const cols = w.addStack();
  cols.layoutHorizontally();
  cols.centerAlignContent();

  const S = spendSummary(d);
  metricColumn(cols, "TODAY", d.today, S && S.today);
  cols.addSpacer();
  metricColumn(cols, WEEK_STARTS_MONDAY ? "THIS WEEK (Mon→)" : "THIS WEEK", d.week, S && S.week);

  w.addSpacer();
  const foot = w.addText(footerText(d, S));
  foot.font = Font.regularSystemFont(9);
  foot.textColor = C.dim;
  foot.lineLimit = 1;
  foot.minimumScaleFactor = 0.8;
}

function buildError(w, msg, cached) {
  bg(w);
  w.setPadding(14, 16, 14, 16);
  const h = w.addText("CRATE HACKERS");
  h.font = Font.semiboldSystemFont(9);
  h.textColor = C.accent;
  w.addSpacer(6);
  // Only show cached totals if they are for today (ET). A cache from before
  // midnight would otherwise show yesterday's sales as today's.
  const sameDay = cached && cached.day === etDateStr(new Date());
  if (sameDay) {
    const t = w.addText(money(cached.today.rev));
    t.font = Font.boldSystemFont(30);
    t.textColor = C.ink;
    const c = w.addText(`${countLine(cached.today)} (cached)`);
    c.font = Font.mediumSystemFont(12);
    c.textColor = C.dim;
    c.lineLimit = 1;
  } else {
    const t = w.addText("Couldn’t load sales");
    t.font = Font.mediumSystemFont(13);
    t.textColor = C.ink;
    if (cached && cached.day) {
      const l = w.addText(`Last loaded ${shortDay(cached.day)}`);
      l.font = Font.regularSystemFont(11);
      l.textColor = C.dim;
    }
  }
  w.addSpacer();
  if (cached && cached.asOf) addUpdated(w, cached.asOf, 9);
  const e = w.addText(String((msg && msg.message) || msg).slice(0, 60));
  e.font = Font.regularSystemFont(9);
  e.textColor = C.dim;
  e.lineLimit = 2;
}

// ----------------------------- MAIN -----------------------------------------
async function main() {
  const w = new ListWidget();
  w.url = SHEET_URL; // tap widget -> open the sheet
  const family = config.widgetFamily || "medium";

  let data, err = null;
  try {
    data = aggregate(await getCSV(), new Date());
    saveCache(data);
  } catch (e) {
    err = e;
    data = loadCache();
  }

  // Ad spend is extra: if it fails, show sales anyway (with today's cached
  // spend if there is one).
  if (data && !err) {
    try {
      data.spend = await getSpend();
      if (data.spend.status === "ok") saveSpendCache(data.spend);
    } catch (e) {
      data.spendErr = e;
      const c = loadSpendCache();
      if (c && c.today === data.day) data.spend = { ...c, status: "cached" };
    }
  }

  if (err || !data) {
    buildError(w, err || "no data", data);
  } else if (family === "small") {
    buildSmall(w, data);
  } else {
    buildMedium(w, data);
  }

  // Ask for a refresh in ~15 min (iOS decides the final cadence).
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
