// Step mode and slow motion: shows on the page itself what the sandbox is waiting for, and what each ad slot has so far.
if (LAB.step || LAB.pace > 1) (function () {
  var text = "", es = new EventSource("http://localhost:9000/api/stream");
  if (LAB.pace > 1) {
    var base = "Slowed down " + LAB.pace + " times", idle;
    text = base;
    es.addEventListener("hop", function (e) {
      var d = JSON.parse(e.data), h = d.hop, now = { bid: "the SSPs are deciding", auction: "the auction is running", addecision: "GAM is choosing the ad", creative: "the ad image is on its way", identity: "Trusted Server creates the ID" }[h.kind];
      if (d.run !== LAB.run || h.end != null) return;
      if (now) text = base + ": " + now;
      clearTimeout(idle); idle = setTimeout(function () { text = ""; }, 8000);
    });
  } else es.addEventListener("gates", function (e) { var g = JSON.parse(e.data).gates[0]; text = g ? "Paused: " + g.title : ""; paint(); });
  function paint() {
    if (!document.body) return;
    if (!LAB.bar) { LAB.bar = document.createElement("div"); LAB.bar.className = "lab-bar"; LAB.bar.setAttribute("role", "status"); }
    if (!LAB.bar.isConnected) document.body.appendChild(LAB.bar);
    LAB.bar.hidden = !text; LAB.bar.textContent = text;
    ["ad-billboard", "ad-rectangle"].forEach(function (id) {
      var el = document.getElementById(id); if (!el) return;
      var bid = window.tsjs && tsjs.bids && tsjs.bids[id];
      if (!bid && window.pbjs && pbjs.getHighestCpmBids) { var b = pbjs.getHighestCpmBids(id)[0]; if (b) bid = { hb_pb: b.cpm.toFixed(2), hb_bidder: b.bidder }; }
      if (el.querySelector("iframe")) el.removeAttribute("data-lab");
      else el.setAttribute("data-lab", bid && bid.hb_pb ? "Best bid is in the page: $" + bid.hb_pb + " from " + bid.hb_bidder : "Ad slot: no bids yet");
    });
  }
  setInterval(paint, 200);
})();
