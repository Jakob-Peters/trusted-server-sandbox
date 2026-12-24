// A small stand-in for a consent platform (CMP): shows a notice, stores a TCF string and answers __tcfapi.
(function () {
  var tc = LAB.cookie("euconsent-v2"), first = !tc, listeners = [];
  function data(status, id) {
    var ok = tc === LAB.tc.yes || (!!tc && tc !== LAB.tc.no), all = {}, n;
    for (n = 1; n <= 11; n++) all[n] = ok;
    return { tcString: tc || "", gdprApplies: true, eventStatus: status, cmpStatus: "loaded", listenerId: id, cmpId: 7, tcfPolicyVersion: 5, isServiceSpecific: true, purpose: { consents: all, legitimateInterests: all }, vendor: { consents: {}, legitimateInterests: {} }, specialFeatureOptins: {}, publisher: { restrictions: {} } };
  }
  window.__tcfapi = function (cmd, version, cb, arg) {
    if (cmd === "ping") cb({ gdprApplies: true, cmpLoaded: true, cmpStatus: "loaded", displayStatus: tc ? "hidden" : "visible", apiVersion: "2.2" }, true);
    else if (cmd === "addEventListener") { listeners.push(cb); cb(data(tc ? "tcloaded" : "cmpuishown", listeners.length), true); }
    else if (cmd === "removeEventListener") { delete listeners[arg - 1]; cb(true, true); }
    else if (cmd === "getTCData") cb(data(tc ? "tcloaded" : "cmpuishown"), true);
    else cb(null, false);
  };
  LAB.log("cmpready", "Consent is ready");
  if (!first) return;

  document.addEventListener("DOMContentLoaded", function () {
    var box = document.createElement("div");
    box.className = "lab-cmp"; box.setAttribute("role", "dialog"); box.setAttribute("aria-label", "Consent");
    box.innerHTML = "<p><b>May we use cookies for ads?</b><br>This is a stand-in for a real consent notice.</p><button type=button value=no>Reject</button><button type=button value=yes>Accept</button>";
    document.body.appendChild(box);
    LAB.log("cmp", "The consent notice is shown");
    box.addEventListener("click", function (e) { if (e.target.value) { box.remove(); answer(e.target.value === "yes"); } });
  });

  async function answer(ok) {
    tc = ok ? LAB.tc.yes : LAB.tc.no;
    document.cookie = "euconsent-v2=" + tc + "; Domain=." + location.hostname + "; Path=/; Max-Age=31536000; SameSite=Lax";
    LAB.log("consent", ok ? "The reader accepted" : "The reader rejected");
    listeners.forEach(function (cb, i) { cb(data("useractioncomplete", i + 1), true); });
    if (LAB.site === "today") return;
    await fetch("/_ts/api/v1/ec", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ tcString: tc }) });
    if (!LAB.serverAuction || !ok) return;
    var r = await fetch("/_ts/page-bids?path=" + encodeURIComponent(location.pathname), { credentials: "include", headers: { "X-TSJS-Page-Bids": "1" } });
    var d = await r.json(), ts = window.tsjs;
    ts.adSlots = d.slots; ts.bids = d.bids;
    if (ts.adInit) ts.adInit(); else ts.scheduleInitialAdInit(d.bids);
  }
})();
