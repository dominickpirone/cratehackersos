// ============================================================================
//  CRATE HACKERS — push daily Google Ads spend to CHOS  (Google Ads Script)
// ----------------------------------------------------------------------------
//  Feeds the Google half of the ad spend shown on the Crate Hackers Sales
//  widget. Runs inside the Google Ads account, so it needs no API keys.
//
//  SET UP (once, ~2 minutes):
//   1. Google Ads (the Crate Hackers account) -> Tools -> Bulk actions -> Scripts
//      -> + New script. Paste this whole file in, replacing what's there.
//   2. Put the CHOS ad-spend token in TOKEN below (the ADSPEND_TOKEN env var
//      on the cratehackersos Render service).
//   3. Click Authorize, then Run. The log should end with "200 {"ok":true...".
//   4. Save, then set Frequency to Hourly.
//
//  Each run sends the last 35 days of cost (account time zone), so a missed
//  run heals itself on the next one.
// ============================================================================

var ENDPOINT = "https://os.cratehackers.com/api/adspend/google";
var TOKEN = "PASTE_ADSPEND_TOKEN_HERE";

function main() {
  var account = AdsApp.currentAccount();
  var tz = account.getTimeZone();
  var now = new Date();
  var to = Utilities.formatDate(now, tz, "yyyy-MM-dd");
  var from = Utilities.formatDate(new Date(now.getTime() - 34 * 86400000), tz, "yyyy-MM-dd");

  var rows = AdsApp.search(
    "SELECT segments.date, metrics.cost_micros FROM customer " +
    "WHERE segments.date BETWEEN '" + from + "' AND '" + to + "'"
  );
  var days = [];
  while (rows.hasNext()) {
    var r = rows.next();
    days.push({ date: r.segments.date, cost: Math.round(Number(r.metrics.costMicros) / 10000) / 100 });
  }

  var res = UrlFetchApp.fetch(ENDPOINT, {
    method: "post",
    contentType: "application/json",
    headers: { Authorization: "Bearer " + TOKEN },
    payload: JSON.stringify({ customerId: account.getCustomerId(), timeZone: tz, from: from, to: to, days: days }),
    muteHttpExceptions: true,
  });
  var code = res.getResponseCode();
  Logger.log(code + " " + res.getContentText().slice(0, 300));
  if (code !== 200) throw new Error("CHOS did not accept the spend push (" + code + ")");
}
