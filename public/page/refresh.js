// Sandbox glue for the refresh scenario. It calls the same POST /auction endpoint that Trusted Server's slim Prebid module uses.
LAB.refresh = async function () {
  var tag = googletag, slots = tag.pubads().getSlots();
  LAB.log("refresh", "The slots refresh, so new bids are needed");
  if (!LAB.serverAuction) { slots.forEach(function (s) { s.clearTargeting(); }); return LAB.runAuction(); }
  var size = { "ad-billboard": [970, 250], "ad-rectangle": [300, 250] }, pl = { "ad-billboard": "bb-1", "ad-rectangle": "mr-1" };
  var r = await fetch("/auction", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ adUnits: slots.map(function (s) {
    var id = s.getSlotElementId(); return { code: id, mediaTypes: { banner: { sizes: [size[id]] } }, bids: LAB.ssps.map(function (b) { return { bidder: b, params: { placement: pl[id] } }; }) };
  }) }) });
  var d = await r.json(), bids = {};
  (d.seatbid || []).forEach(function (sb) { sb.bid.forEach(function (b) { bids[b.impid] = { hb_pb: b.price.toFixed(2), hb_bidder: sb.seat, hb_adid: b.id || b.adid || b.crid, adm: b.adm, w: b.w, h: b.h }; }); });
  window.tsjs.bids = bids;
  slots.forEach(function (s) { var b = bids[s.getSlotElementId()]; s.clearTargeting(); if (b) ["hb_pb", "hb_bidder", "hb_adid"].forEach(function (k) { s.setTargeting(k, b[k]); }); });
  tag.pubads().refresh(slots);
};
if (new URLSearchParams(location.search).get("lab") === "refresh") (function wait(n) {
  var f = document.querySelector("#ad-billboard iframe"); if (f) return setTimeout(LAB.refresh, 2000); if (n) setTimeout(function () { wait(n - 1); }, 100);
})(100);
