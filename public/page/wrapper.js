// Stands in for a publisher's client-side ad wrapper: real Prebid.js, four test bidders, then GPT.
(function () {
  var pbjs = (window.pbjs = window.pbjs || {}); pbjs.que = pbjs.que || [];
  var tag = (window.googletag = window.googletag || {}); tag.cmd = tag.cmd || [];
  var sizes = { "ad-billboard": [970, 250], "ad-rectangle": [300, 250] };
  var params = { "ad-billboard": "bb-1", "ad-rectangle": "mr-1" };
  pbjs.que.push(function () {
    LAB.ssps.forEach(function (code) {
      pbjs.registerBidAdapter(null, code, {
        code: code, supportedMediaTypes: ["banner"],
        isBidRequestValid: function () { return true; },
        buildRequests: function (bids, br) {
          return { method: "POST", url: "http://" + code + ".ssp.localhost:9003/bid?lab_run=" + LAB.run, options: { withCredentials: true, contentType: "text/plain" }, bids: bids,
            data: JSON.stringify({ page: location.href, consent: br.gdprConsent && br.gdprConsent.consentString, imp: bids.map(function (b) { return { id: b.bidId, w: b.sizes[0][0], h: b.sizes[0][1], placement: b.params.placement }; }) }) };
        },
        interpretResponse: function (r) {
          return (r.body.bids || []).map(function (b) { return { requestId: b.impid, cpm: b.price, width: b.w, height: b.h, ad: b.adm, creativeId: b.crid, currency: "USD", netRevenue: true, ttl: 300, meta: { advertiserDomains: ["advertiser.example"] } }; });
        },
      });
    });
    // Like a live wrapper, Prebid.js waits for the consent answer before it asks anyone for bids.
    pbjs.onEvent("auctionInit", function () { LAB.log("auction", "Prebid.js starts the auction in the browser"); });
    pbjs.setConfig({ priceGranularity: "dense", bidderTimeout: LAB.step || LAB.pace > 1 ? 3600000 : 1000, consentManagement: { gdpr: { cmpApi: "iab", timeout: 600000, defaultGdprScope: true } } });
    pbjs.addAdUnits(Object.keys(sizes).map(function (id) {
      return { code: id, mediaTypes: { banner: { sizes: [sizes[id]] } }, bids: LAB.ssps.map(function (s) { return { bidder: s, params: { placement: params[id] } }; }) };
    }));
  });
  LAB.runAuction = function () {
    pbjs.que.push(function () {
            pbjs.requestBids({ bidsBackHandler: function (b, timedOut) {
        LAB.log("bids", timedOut ? "Auction closed at the timeout" : "All bids are back in the browser");
        tag.cmd.push(function () {
          Object.keys(sizes).forEach(function (id) {
            var s = tag.pubads().getSlots().find(function (x) { return x.getSlotElementId() === id; });
            if (!s) s = tag.defineSlot("/1234567/demo/" + id.slice(3), [sizes[id]], id).addService(tag.pubads());
          });
          tag.pubads().disableInitialLoad(); tag.pubads().enableSingleRequest(); tag.enableServices();
          pbjs.setTargetingForGPTAsync();
          tag.pubads().refresh();
        });
      } });
    });
  };
  LAB.runAuction();
})();
