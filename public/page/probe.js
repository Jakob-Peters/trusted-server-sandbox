// Sandbox instrumentation only: tells the inspector what happens inside the page.
(function () {
  var q = [];
  function flush() {
    if (!q.length) return;
    fetch("http://localhost:9000/api/probe", { method: "POST", mode: "no-cors", keepalive: true, headers: { "content-type": "text/plain" }, body: JSON.stringify({ run: LAB.run, events: q.splice(0) }) });
  }
  LAB.log = function (type, text, data, at) {
    q.push({ type: type, text: text, data: data, at: at || performance.timeOrigin + performance.now() });
    clearTimeout(LAB.t); LAB.t = setTimeout(flush, 30);
  };
  LAB.cookie = function (n) { var m = document.cookie.match("(?:^|; )" + n + "=([^;]*)"); return m && m[1]; };
  try {
    new PerformanceObserver(function (l) {
      l.getEntries().forEach(function (e) { if (e.name === "first-contentful-paint") LAB.log("fcp", "First text and images are visible", null, performance.timeOrigin + e.startTime); });
    }).observe({ type: "paint", buffered: true });
  } catch (e) {}
  document.addEventListener("DOMContentLoaded", function () { LAB.log("dcl", "The browser has parsed the whole page", { cookiesVisibleToScripts: document.cookie.split("; ").map(function (c) { return c.split("=")[0]; }) }); });
  addEventListener("load", function () { LAB.log("load", "Page load finished"); });
  addEventListener("pagehide", flush);
})();
