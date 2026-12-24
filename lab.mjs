// Trusted Server sandbox. Start with: node lab.mjs   → inspector on http://localhost:9000
import { existsSync, readFileSync } from "node:fs";
import { extname, join, dirname, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULTS, PORT, body, lab, listen, modeFlags, reply, startServices } from "./lib/services.mjs";
import { rec } from "./lib/recorder.mjs";
import { startTs } from "./lib/trusted-server.mjs";
import { SCENARIOS } from "./lib/scenarios.mjs";

const ROOT = dirname(fileURLToPath(import.meta.url));
const json = (res, data, status = 200) => reply(res, status, { "content-type": "application/json", "cache-control": "no-store" }, JSON.stringify(data));
const merge = (a, b) => { for (const k of Object.keys(b)) if (k in a) { if (typeof a[k] === "object") merge(a[k], b[k]); else if (typeof b[k] === typeof a[k]) a[k] = b[k]; } return a; };
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };

async function inspector(req, res) {
  const u = new URL(req.url, "http://localhost"), p = u.pathname;
  // Only the inspector itself may change things; the page probe is the one cross-site caller.
  if (req.method === "POST" && p !== "/api/probe" && req.headers.origin !== `http://localhost:${PORT.lab}`) return json(res, { error: "origin" }, 403);
  if (p === "/api/stream") { res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", "access-control-allow-origin": /^http:\/\/(today|full|nogam|aws|cookie)\.localhost:8080$/.test(req.headers.origin || "") ? req.headers.origin : "null" }); res.write("retry: 1000\n\n"); return rec.subscribe(res); }
  if (p === "/api/state") return json(res, { mode: lab.mode, settings: lab.settings, defaults: DEFAULTS, scenarios: SCENARIOS, runs: rec.list(), current: rec.current()?.id, gates: rec.gates() });
  if (p.startsWith("/api/run/")) { const r = rec.get(p.slice(9)); return r ? json(res, r) : json(res, { error: "not found" }, 404); }
  if (p === "/api/probe" && req.method === "POST") {
    const d = JSON.parse(await body(req));
    if (rec.current()?.id === d.run) for (const e of d.events) rec.event({ node: "browser", type: String(e.type), text: String(e.text), data: e.data, at: +e.at });
    return reply(res, 204, {});
  }
  if (p === "/api/mode" && req.method === "POST") { const { mode } = JSON.parse(await body(req)); if (["step", "slow", "live"].includes(mode)) lab.mode = mode; return json(res, { mode: lab.mode }); }
  if (p === "/api/settings" && req.method === "POST") { merge(lab.settings, JSON.parse(await body(req))); return json(res, lab.settings); }
  if (p === "/api/release" && req.method === "POST") { rec.release(JSON.parse(await body(req))); return json(res, { gates: rec.gates() }); }
  if (p === "/api/clear" && req.method === "POST") { rec.clear(); return json(res, []); }
  if (p === "/api/start" && req.method === "POST") {
    const { scenario, keep, mode } = JSON.parse(await body(req)), s = SCENARIOS.find((x) => x.id === scenario);
    if (!s) return json(res, { error: "unknown scenario" }, 404);
    if (!keep) lab.settings = structuredClone(DEFAULTS);
    merge(lab.settings, s.settings || {});
    const run = rec.start({ scenario: s.id, site: s.site, title: s.title, pending: true, ...modeFlags(mode), settings: structuredClone(lab.settings) });
    const q = new URLSearchParams({ consent: s.consent || "yes", ec: s.ec || "keep", to: s.path || "/" });
    return json(res, { id: run.id, url: `http://${s.site}.localhost:${PORT.cdn}/__lab/go?${q}`, settings: lab.settings });
  }
  const f = join(ROOT, "public/inspector", normalize(p === "/" ? "/index.html" : p));
  if (!f.startsWith(join(ROOT, "public/inspector")) || !existsSync(f) || !extname(f)) return reply(res, 404, {}, "Not found");
  reply(res, 200, { "content-type": TYPES[extname(f)] || "application/octet-stream", "cache-control": "no-store" }, readFileSync(f));
}

startServices();
listen(PORT.lab, inspector);
const servers = [];
process.on("exit", () => servers.forEach((s) => s.child.kill("SIGTERM")));
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => process.exit(0));
for (const [set, step] of [[PORT.ts, false], [PORT.tsStep, true]]) for (const [site, port] of Object.entries(set)) servers.push({ site, ...startTs(site, port, PORT.origin[site], step) });

for (const s of servers) {
  let ok = false;
  for (let i = 0; i < 60 && !ok; i++) { await new Promise((r) => setTimeout(r, 100)); ok = await fetch(`http://127.0.0.1:${s.port}${s.edition === "native" ? "/ready" : "/health"}`).then((r) => r.ok, () => false); }
  console.log(`${ok ? "ready " : "FAILED"}  Trusted Server v1.2.0 (${s.site}, ${s.edition} edition${s.step ? ", step mode" : ""}) on 127.0.0.1:${s.port}`);
  if (!ok) console.log(s.log.slice(-25).join("\n"));
}
console.log(`\nInspector: http://localhost:${PORT.lab}`);
