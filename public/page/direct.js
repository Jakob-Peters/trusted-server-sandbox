// The "without GAM" setup. Trusted Server's GAM integration is off, so nothing else defines this function.
// Trusted Server calls it from the last lines of the page, with the winning bids. We show them on the spot.
window.tsjs = window.tsjs || {};
tsjs.scheduleInitialAdInit = function (bids) {
  tsjs.bids = bids;
  LAB.log("render", "The page shows the winning bids without asking GAM");
  Object.keys(bids).forEach(function (id) {
    var b = bids[id], el = document.getElementById(id), f = document.createElement("iframe");
    if (!el || !b.adm) return;
    f.width = b.w; f.height = b.h; f.title = "Advertisement";
    f.setAttribute("sandbox", "allow-forms allow-popups allow-popups-to-escape-sandbox allow-scripts");
    f.addEventListener("load", function () { LAB.log("ad", id + " shows an ad (Prebid bid " + b.hb_pb + ")", { id: id, bidder: b.hb_bidder, winner: "prebid" }); });
    f.srcdoc = "<style>body{margin:0}</style>" + b.adm;
    el.textContent = ""; el.appendChild(f);
    if (b.nurl) navigator.sendBeacon(b.nurl);
  });
};
