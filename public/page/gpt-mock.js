/* Sandbox stand-in for Google's gpt.js. Same public API shape, but the "ad server" is local. */
(function () {
  var tag = (window.googletag = window.googletag || {}); if (tag.apiReady) return;
  var queued = tag.cmd || [], slots = [], page = {}, listeners = {}, noInitial = false, enabled = false;
  function arr(v) { return Array.isArray(v) ? v : [String(v)]; }
  function fire(n, e) { (listeners[n] || []).forEach(function (f) { try { f(e); } catch (x) { console.error(x); } }); }
  function Slot(path, size, id) { this.p = path; this.s = Array.isArray(size[0]) ? size : [size]; this.id = id; this.t = {}; }
  Slot.prototype = {
    addService: function () { return this; }, getSlotElementId: function () { return this.id; }, getAdUnitPath: function () { return this.p; },
    getSizes: function () { return this.s.map(function (z) { return { getWidth: function () { return z[0]; }, getHeight: function () { return z[1]; } }; }); },
    setTargeting: function (k, v) { this.t[k] = arr(v); return this; }, getTargeting: function (k) { return this.t[k] || []; }, getTargetingKeys: function () { return Object.keys(this.t); },
    getTargetingMap: function () { return Object.assign({}, this.t); }, updateTargetingFromMap: function (m) { for (var k in m) this.setTargeting(k, m[k]); return this; },
    clearTargeting: function (k) { if (k) delete this.t[k]; else this.t = {}; return this; },
    setConfig: function (c) { for (var k in c.targeting || {}) c.targeting[k] == null ? delete this.t[k] : (this.t[k] = arr(c.targeting[k])); }, getConfig: function () { return { targeting: this.t }; },
    setCollapseEmptyDiv: function () { return this; }, getResponseInformation: function () { return this.info || null; }, getOutOfPage: function () { return false; },
  };
  // What the Prebid Universal Creative does: ask the page for the winning markup, then write it.
  var PUC = "<!doctype html><body style='margin:0'><script>var c=new MessageChannel();c.port1.onmessage=function(e){var r=JSON.parse(e.data);document.write('<style>body{margin:0}<\\/style>'+r.ad);document.close()};parent.postMessage(JSON.stringify({message:'Prebid Request',adId:'%ID%',adServerDomain:''}),'*',[c.port2])<\/script>";
  var ADX = "<!doctype html><body style='margin:0;font:600 22px sans-serif;background:#e8eaed;color:#3c4043;display:grid;place-items:center;height:100vh'>AdX test ad (%P% CPM, made up)</body>";
  async function request(list) {
    list = list.filter(function (s) { return document.getElementById(s.id); }); if (!list.length) return;
    list.forEach(function (s) { fire("slotRequested", { slot: s, serviceName: "publisher_ads" }); });
    var q = list.map(function (s) { var t = {}; for (var k in s.t) t[k] = s.t[k].join(","); return { id: s.id, iu: s.p, size: s.s[0], t: t }; });
    var cust = Object.keys(page).map(function (k) { return k + "=" + page[k]; }).join("&");
    var r = await fetch("http://gam.localhost:9004/gampad/ads?lab_run=" + LAB.run + "&cust_params=" + encodeURIComponent(cust) + "&slots=" + encodeURIComponent(JSON.stringify(q)), { credentials: "include" });
    (await r.json()).slots.forEach(function (d) {
      var s = list.find(function (x) { return x.id === d.id; }), el = document.getElementById(d.id);
      fire("slotResponseReceived", { slot: s, serviceName: "publisher_ads" });
      el.textContent = "";
      if (d.winner !== "none") {
        var f = document.createElement("iframe"); f.width = d.size[0]; f.height = d.size[1]; f.title = "Advertisement"; f.id = "google_ads_iframe_" + s.p + "_0";
        f.addEventListener("load", function () {
          // An ad only counts as shown once its image has really arrived.
          var shown = function () { LAB.log("ad", d.id + " shows an ad (" + (d.winner === "prebid" ? "Prebid bid " + d.candidates.prebid : "AdX") + ")", d); fire("slotOnload", { slot: s }); };
          if (d.winner !== "prebid") return shown();
          (function wait() {
            var img = f.contentDocument && f.contentDocument.images[0];
            if (!img) return setTimeout(wait, 5);
            if (img.complete && img.naturalWidth) shown(); else img.addEventListener("load", shown, { once: true });
          })();
        }, { once: true });
        el.appendChild(f); f.srcdoc = d.winner === "prebid" ? PUC.replace("%ID%", d.adid) : ADX.replace("%P%", d.candidates.adx);
      }
      s.info = { lineItemId: d.winner === "prebid" ? 1001 : 2002, creativeId: 1 };
      fire("slotRenderEnded", { slot: s, serviceName: "publisher_ads", isEmpty: d.winner === "none", size: d.size, lineItemId: s.info.lineItemId, creativeId: 1, sourceAgnosticLineItemId: s.info.lineItemId, sourceAgnosticCreativeId: 1 });
    });
  }
  var pub = {
    addEventListener: function (n, f) { (listeners[n] = listeners[n] || []).push(f); return pub; }, removeEventListener: function (n, f) { listeners[n] = (listeners[n] || []).filter(function (x) { return x !== f; }); },
    getSlots: function () { return slots.slice(); }, refresh: function (l) { request(l || slots); }, enableSingleRequest: function () { return true; }, disableInitialLoad: function () { noInitial = true; }, isInitialLoadDisabled: function () { return noInitial; },
    setTargeting: function (k, v) { page[k] = arr(v); return pub; }, getTargeting: function (k) { return page[k] || []; }, getTargetingKeys: function () { return Object.keys(page); }, clearTargeting: function (k) { if (k) delete page[k]; else page = {}; return pub; },
    collapseEmptyDivs: function () {}, enableLazyLoad: function () {}, setPrivacySettings: function () { return pub; }, setRequestNonPersonalizedAds: function () { return pub; }, setCentering: function () {}, getName: function () { return "publisher_ads"; }, set: function () { return pub; }, get: function () { return null; },
  };
  tag.pubads = function () { return pub; };
  tag.defineSlot = function (p, s, id) { if (slots.some(function (x) { return x.id === id; })) return null; var n = new Slot(p, s, id); slots.push(n); return n; };
  tag.enableServices = function () { enabled = true; };
  tag.display = function (x) { var id = typeof x === "string" ? x : x.getSlotElementId ? x.getSlotElementId() : x.id; if (!noInitial) request(slots.filter(function (s) { return s.id === id; })); };
  tag.destroySlots = function (l) { slots = l ? slots.filter(function (s) { return l.indexOf(s) < 0; }) : []; return true; };
  tag.setConfig = function (c) { if (c.disableInitialLoad != null) noInitial = !!c.disableInitialLoad; for (var k in c.targeting || {}) page[k] = arr(c.targeting[k]); };
  tag.getConfig = function () { return { disableInitialLoad: noInitial, targeting: page }; };
  tag.companionAds = function () { return {}; }; tag.getVersion = function () { return "sandbox"; }; tag.sizeMapping = function () { var m = []; return { addSize: function (a, b) { m.push([a, b]); return this; }, build: function () { return m; } }; };
  tag.apiReady = tag.pubadsReady = true;
  var run = function (f) { try { f(); } catch (e) { console.error(e); } };
  var cmd = { push: function () { for (var i = 0; i < arguments.length; i++) run(arguments[i]); return 1; } };
  tag.cmd = cmd; Array.prototype.slice.call(queued).forEach(run);
  LAB.log("gpt", "GPT is ready");
})();
