// The local stand-ins: CDN, publisher origin, Prebid Server, SSPs and GAM. Each one records what it sees.
import http from "node:http";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, dirname, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { rec, now } from "./recorder.mjs";
import { tcString } from "./tcf.mjs";
import { GATES } from "./gates.mjs";
import { page } from "./site.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const PORT = {
  lab: 9000, cdn: 8080, pbs: 9002, ssp: 9003, gam: 9004,
  origin: { full: 9001, cookie: 9011, today: 9021, aws: 9031, nogam: 9041 },
  ts: { full: 7676, nogam: 7686, aws: 8787, cookie: 8788 },
  // Same builds with very long time limits, so an auction can be paused while someone reads.
  tsStep: { full: 7677, nogam: 7687, aws: 8797 },
};
export const DEFAULTS = {
  rtt: 50, originMs: 120, country: "DK", pbs: true, adx: 1.2,
  ssps: {
    nord: { name: "Nord SSP", ms: 90, cpm: 2.1 },
    bifrost: { name: "Bifrost Ads", ms: 160, cpm: 2.65 },
    havn: { name: "Havn Exchange", ms: 240, cpm: 1.8 },
    sol: { name: "Sol Media", ms: 330, cpm: 3.2 },
  },
};
export const lab = { settings: structuredClone(DEFAULTS), mode: "slow" };
export const SLOWER = 20;
/** How a new page view runs: step (held), slow (everything takes 20 times longer) or live. */
export const modeFlags = (mode = lab.mode) => ({ step: mode === "step", stepped: mode === "step", pace: mode === "slow" ? SLOWER : 1 });

// Documentation-range addresses that the local Fastly simulator maps to countries (see lib/trusted-server.mjs).
export const READER_IP = { DK: "203.0.113.45", SE: "203.0.113.46", US: "203.0.113.47", BR: "203.0.113.48" };
export const CLIENT_IP_SECRET = "sandbox-only-client-ip-secret-0123456789";

const pace = () => rec.current()?.pace || 1;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms * pace()));
const MAX = 120_000;
export const body = (req) =>
  new Promise((ok) => {
    const c = [];
    req.on("data", (d) => c.push(d)).on("end", () => ok(Buffer.concat(c)));
  });
const stepping = () => Boolean(rec.current()?.step);
const hold = (key, extra = {}) => rec.gate({ key, ...GATES[key], ...extra });
export const tsPort = (s) => ((rec.current()?.stepped || pace() > 1) && PORT.tsStep[s]) || PORT.ts[s];
const isText = (t = "") => /json|text|javascript|xml|svg|urlencoded/.test(t);
const textOf = (buf, type) =>
  isText(type) ? buf.toString("utf8").slice(0, MAX) : buf.length ? `[${buf.length} bytes, ${type || "binary"}]` : "";

// Loopback only, on IPv4 and IPv6 (*.localhost resolves to ::1 on macOS).
export const listen = (port, handler) => {
  const safe = (q, s) =>
    handler(q, s).catch((e) => {
      console.error(e);
      if (!s.headersSent) s.writeHead(500);
      s.end();
    });
  for (const h of ["127.0.0.1", "::1"])
    http.createServer(safe).listen(port, h).on("error", (e) => {
      console.error(`Port ${port}: ${e.message}`);
      process.exit(1);
    });
};
export const reply = (res, status, headers, data) => {
  res.writeHead(status, headers);
  res.end(data);
};
const caller = (req) => (req.headers["sec-fetch-mode"] || req.headers.origin ? "browser" : "ts");
const TYPES = {
  ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".jpg": "image/jpeg",
  ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".webp": "image/webp",
};
const kindOf = (path, dest) => {
  if (dest === "document") return "document";
  if (path.startsWith("/_ts/api/v1/ec")) return "identity";
  if (/^\/(_ts\/page-bids|auction)/.test(path)) return "auction";
  if (path.startsWith("/first-party/")) return "creative";
  return /tsjs|gpt|\.js(\?|$)/.test(path) ? "script" : "asset";
};

/* ---------- CDN: the reader's entry point ---------- */
const siteOf = (host = "") => (/^(today|cookie|full|nogam|aws)\./.exec(host) || [])[1];
// A returning reader needs an ID that Trusted Server has on record. The simulator forgets them on restart, so ask for one first.
async function knownReader(req, s) {
  const tc = /(?:^|; )euconsent-v2=([^;]+)/.exec(req.headers.cookie || "")?.[1] || tcString(true);
  const id = /(?:^|; )ts-ec=([^;]+)/.exec(req.headers.cookie || "")?.[1], port = tsPort(s);
  if (id && known.has(`${port} ${id}`)) return [];
  const host = `${s}.localhost:${PORT.cdn}`;
  return new Promise((ok) => {
    const r = http.request({ host: "127.0.0.1", port, method: "POST", path: "/_ts/api/v1/ec", headers: { host, origin: `http://${host}`, "sec-fetch-site": "same-origin", "user-agent": req.headers["user-agent"], "content-type": "application/json", cookie: `euconsent-v2=${tc}`, ...edgeHeaders(s) } }, (x) => {
      x.resume();
      const c = [].concat(x.headers["set-cookie"] || []).filter((v) => /^ts-ec=./.test(v));
      c.forEach((v) => known.add(`${port} ${/^ts-ec=([^;]+)/.exec(v)[1]}`));
      ok(c);
    });
    r.on("error", () => ok([]));
    r.end(JSON.stringify({ tcString: tc }));
  });
}
const known = new Set();
// What our CDN adds for each edition: a vouched reader IP for Fastly, a country for the CloudFront-style container.
const onFastly = (s) => s === "full" || s === "nogam";
const edgeHeaders = (s) => (onFastly(s) ? { "x-ts-client-ip": READER_IP[lab.settings.country] || READER_IP.DK, "x-ts-client-ip-auth": CLIENT_IP_SECRET } : { "cloudfront-viewer-country": lab.settings.country, "x-origin-lab": "lab-cdn" });

// Sets up the reader for a scenario: known consent, no consent, or a forgotten Edge Cookie.
async function prepare(req, res, s, q) {
  const d = `Domain=.${s}.localhost; Path=/`, out = [], fresh = q.get("consent") === "none";
  const drop = (n) => out.push(`${n}=; ${d}; Max-Age=0`, `${n}=; Path=/; Max-Age=0`);
  if (fresh) drop("euconsent-v2");
  else {
    if (!/euconsent-v2=/.test(req.headers.cookie || "")) out.push(`euconsent-v2=${tcString(true)}; ${d}; Max-Age=31536000; SameSite=Lax`);
  }
  if (q.get("ec") === "clear") ["ts-ec", "ts-eids"].forEach(drop);
  else if (PORT.ts[s]) out.push(...(await knownReader(req, s)));
  const to = JSON.stringify(q.get("to") || "/").replaceAll("<", "\\u003c");
  reply(res, 200, { "content-type": "text/html", "set-cookie": out, "cache-control": "no-store" }, `<!doctype html><title>Preparing…</title><script>location.replace(new URL(${to},location.origin).pathname+new URL(${to},location.origin).search)</script>`);
}

async function cdn(req, res) {
  const s = siteOf(req.headers.host);
  const u = new URL(req.url, "http://x");
  if (!s) return reply(res, 404, { "content-type": "text/plain" }, "Use today.localhost, full.localhost, nogam.localhost, aws.localhost or cookie.localhost");
  if (u.pathname === "/__lab/go") return prepare(req, res, s, u.searchParams);
  if (u.pathname === "/favicon.ico") return reply(res, 204, {});

  const dest = req.headers["sec-fetch-dest"];
  let fresh = [];
  if (dest === "document") {
    const run = rec.current();
    if (run?.pending && run.site === s) {
      run.pending = false;
      rec.zero();
    } else {
      const page = u.pathname === "/" ? "the front page" : decodeURIComponent(u.pathname.split("/").filter(Boolean).pop());
      // A reload repeats the scenario, except those that only make sense the first time.
      const again = run?.site === s && run.hops[0]?.url === `http://${req.headers.host}${req.url}` && !["first", "noconsent"].includes(run.scenario);
      rec.start({ scenario: again ? run.scenario : "manual", site: s, title: again ? run.title : `Browsing ${page}`, settings: structuredClone(lab.settings), ...modeFlags() });
    }
    // Slow motion and full speed use separate Trusted Servers, so the reader's ID may be unknown to this one.
    if (PORT.tsStep[s] && /ts-ec=/.test(req.headers.cookie) && /euconsent-v2=/.test(req.headers.cookie)) {
      fresh = await knownReader(req, s);
      const id = fresh.length && /^ts-ec=([^;]+)/.exec(fresh[0])[1];
      if (id) req.headers.cookie = req.headers.cookie.replace(/ts-ec=[^;]*/, `ts-ec=${id}`);
      rec.zero();
    }
  }
  const run = rec.current()?.id;
  const reqBody = await body(req);
  const kind = kindOf(u.pathname, dest);
  // The stylesheet gets no simulated delay: HTTP/1.1 on localhost would queue them, a real HTTP/2 site would not.
  const rtt = kind === "asset" ? 0 : lab.settings.rtt;
  const reqText = textOf(reqBody, req.headers["content-type"]);
  const end = rec.begin({ from: "browser", to: "cdn", kind, method: req.method, url: `http://${req.headers.host}${req.url}`, reqHeaders: req.headers, reqBody: reqText }, run);
  await sleep(rtt / 2);
  if (rec.current()?.id !== run) return res.destroy(); // the page was reloaded in the meantime
  if (kind === "document") await hold("ask");
  else if (kind === "identity") await hold("identity");
  else if (kind === "auction") await hold(u.pathname === "/auction" ? "refresh" : "pagebids");
  else if (kind === "creative" && /creative\.svg/.test(req.url)) await hold("adfile", { group: "adfile", ...(s === "nogam" ? { text: GATES.adfile.nogam } : {}) });
  else if (u.pathname === "/lab/prebid.js") await hold("prebidjs");

  // What a real CDN does before handing over: drop spoofable headers, add the reader's country and its own credential.
  const headers = Object.fromEntries(
    Object.entries(req.headers).filter(([k]) => !/^(x-ts-client|cloudfront-|x-forwarded-|x-origin-|connection|accept-encoding)/.test(k)),
  );
  headers["accept-encoding"] = "identity"; // so the recorder can show readable bodies
  const viaTs = s !== "today";
  if (viaTs) Object.assign(headers, edgeHeaders(s));
  const target = viaTs ? tsPort(s) : PORT.origin.today;
  const endUp = viaTs
    ? rec.begin({ from: "cdn", to: "ts", kind, method: req.method, url: `http://127.0.0.1:${target}${req.url}`, reqHeaders: headers, reqBody: reqText }, run)
    : null;

  await new Promise((done) => {
    const fail = (e) => {
      if (!res.headersSent) reply(res, 502, { "content-type": "text/plain" }, `Upstream error: ${e.message}`);
      else res.end();
      endUp?.({ status: 502, error: e.message });
      end({ status: 502, error: e.message });
      done();
    };
    const up = http.request({ host: "127.0.0.1", port: target, method: req.method, path: req.url, headers }, async (r) => {
      try {
        if (kind === "document") await hold(viaTs ? (s === "aws" ? "pageaws" : s === "cookie" ? "pageplain" : "page") : "pageplain");
        const first = rec.t();
        const parts = [], chunks = [];
        const out = { ...r.headers };
        for (const h of ["connection", "transfer-encoding", "keep-alive"]) delete out[h];
        const minted = [].concat(out["set-cookie"] || []);
        minted.forEach((c) => { const id = /^ts-ec=([^;]+)/.exec(c)?.[1]; if (id && viaTs) known.add(`${target} ${id}`); });
        if (fresh.length) out["set-cookie"] = [...fresh, ...minted];
        end.note({ back: true, status: r.statusCode });
        await sleep(rtt / 2);
        const arrived = rec.t();
        if (kind === "document") end.note({ first: arrived });
        res.writeHead(r.statusCode, out);
        res.flushHeaders();
        for await (const c of r) {
          // The tail of a streamed page is the part that carries the bids.
          if (kind === "document" && chunks.length && c.includes("scheduleInitialAdInit") && onFastly(s)) await hold("tail");
          parts.push(c);
          chunks.push({ t: rec.t(), bytes: c.length });
          res.write(c);
        }
        res.end();
        const all = Buffer.concat(parts);
        const info = { status: r.statusCode, resHeaders: r.headers, resBody: textOf(all, r.headers["content-type"]), bytes: all.length, chunks };
        endUp?.({ ...info, first });
        end({ ...info, first: arrived });
        done();
      } catch (e) {
        fail(e);
      }
    });
    up.on("error", fail);
    up.end(reqBody);
  });
}

/* ---------- Publisher origin: an invented news site with two ad slots ---------- */
const inline = (f) => `<script>${readFileSync(join(ROOT, "public/page", f), "utf8")}</script>`;
const usesTsAuction = (s) => onFastly(s) || s === "aws";
function render(path, s) {
  const gpt = usesTsAuction(s) ? "https://securepubads.g.doubleclick.net/tag/js/gpt.js" : `http://gam.localhost:${PORT.gam}/gpt.js`;
  const lab = JSON.stringify({ site: s, run: rec.current()?.id, step: stepping(), pace: pace(), serverAuction: usesTsAuction(s), ssps: Object.keys(DEFAULTS.ssps), tc: { yes: tcString(true), no: tcString(false) } });
  const wrapper = `<script async src="/lab/prebid.js"></script>\n<script async src="/lab/wrapper.js"></script>\n`;
  const head = [
    `<script>window.LAB=${lab}</script>`, inline("probe.js"), inline("overlay.js"), inline("cmp.js"),
    s === "nogam" ? inline("direct.js") : `${usesTsAuction(s) ? "" : wrapper}<script async src="${gpt}"></script>`,
    `<link rel="stylesheet" href="/lab/page.css">`,
  ].join("\n");
  return page(path, head, inline("refresh.js"));
}

const origin = (s) => async (req, res) => {
  const u = new URL(req.url, "http://x");
  const path = normalize(decodeURIComponent(u.pathname));
  await body(req);
  const doc = !extname(path);
  const end = rec.begin({ from: s === "today" ? "cdn" : "ts", to: "origin", kind: doc ? "document" : kindOf(path, ""), method: req.method, url: `http://127.0.0.1:${PORT.origin[s]}${req.url}`, reqHeaders: req.headers });
  if (doc) await hold("origin", { text: s === "today" ? GATES.origin.today : GATES.origin.text });
  await sleep(doc ? lab.settings.originMs : 5);
  const html = doc && render(path, s);
  const file = doc ? "" : path === "/lab/prebid.js" ? join(ROOT, "vendor/prebid.js") : join(ROOT, "public/page", path.replace(/^\/lab\//, ""));
  if (doc ? !html : !path.startsWith("/lab/") || !existsSync(file) || !statSync(file).isFile()) {
    reply(res, 404, { "content-type": "text/html" }, "<h1>404</h1>");
    return end({ status: 404 });
  }
  const type = TYPES[doc ? ".html" : extname(file)] || "application/octet-stream";
  const headers = { "content-type": type, "cache-control": doc ? "no-cache" : "no-store" };
  if (doc) {
    reply(res, 200, headers, html);
    return end({ status: 200, resHeaders: headers, resBody: html, bytes: Buffer.byteLength(html) });
  }
  const size = statSync(file).size;
  res.writeHead(200, headers);
  createReadStream(file).pipe(res);
  end({ status: 200, resHeaders: headers, bytes: size, resBody: isText(type) && size < 40_000 ? readFileSync(file, "utf8") : `[${size} bytes, ${type}]` });
};

/* ---------- SSPs (mock) ---------- */
const sspBase = (id) => `http://${id}.ssp.localhost:${PORT.ssp}`;
const price = (id, w) => +(lab.settings.ssps[id].cpm * (w === 300 ? 0.62 : 1)).toFixed(2);
const adm = (id, w, h) =>
  `<a href="${sspBase(id)}/click" target="_blank"><img src="${sspBase(id)}/creative.svg?w=${w}&h=${h}&cpm=${price(id, w)}" width="${w}" height="${h}" alt="Test ad from ${lab.settings.ssps[id].name}" style="display:block;border:0"></a>` +
  `<img src="${sspBase(id)}/px.svg?imp=1" width="1" height="1" style="position:absolute" alt="">`;
const HUE = { nord: "#1d4ed8", bifrost: "#7c3aed", havn: "#0f766e", sol: "#9d174d" };
function creativeSvg(id, w, h, cpm) {
  if (w === 1) return `<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>`;
  const big = w > 400;
  const line = (y, size, text, extra = "") => `<text x="24" y="${y}" font-size="${size}" ${extra}>${text}</text>`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="100%" height="100%" fill="${HUE[id]}"/>` +
    `<g fill="#fff" font-family="IBM Plex Sans,Helvetica,Arial,sans-serif">` +
    line(56, big ? 34 : 26, lab.settings.ssps[id].name, 'font-weight="600"') +
    line(h - 58, big ? 26 : 20, `Test ad ${w}x${h}`) +
    line(h - 26, big ? 20 : 16, `Bid: $${cpm} CPM (made up)`, 'opacity=".85"') +
    `</g></svg>`
  );
}

async function ssp(req, res) {
  const id = /^([a-z]+)\.ssp\./.exec(req.headers.host || "")?.[1];
  const cfg = lab.settings.ssps[id];
  const u = new URL(req.url, "http://x");
  if (!cfg) return reply(res, 404, {}, "");
  const from = req.headers["x-lab-pbs"] ? "pbs" : caller(req);
  const data = await body(req);
  const cors = { "access-control-allow-origin": req.headers.origin || "*", "access-control-allow-credentials": "true" };
  if (req.method === "OPTIONS") return reply(res, 204, { ...cors, "access-control-allow-headers": "content-type" });
  const kind = u.pathname === "/bid" ? "bid" : /win|px/.test(u.pathname) ? "beacon" : "creative";
  const end = rec.begin({ from, to: id, kind, method: req.method, url: `http://${req.headers.host}${req.url}`, reqHeaders: req.headers, reqBody: textOf(data, "application/json") }, req.headers["x-lab-run"] || u.searchParams.get("lab_run"));
  const rtt = from === "browser" ? lab.settings.rtt : 4;
  if (kind === "bid") {
    const tooSlow = from === "pbs" && cfg.ms > DEADLINE;
    if (!tooSlow) await hold("bid", { run: req.headers["x-lab-run"] || u.searchParams.get("lab_run"), group: "bid", node: id, title: `${cfg.name} has the bid request`, text: from === "browser" ? GATES.bid.today : GATES.bid.text });
    await sleep(cfg.ms + rtt / 2);
    let ask = {};
    try { ask = JSON.parse(data); } catch {}
    const text = JSON.stringify({
      bids: (ask.imp || []).map((i) => ({ impid: i.id, price: price(id, i.w), w: i.w, h: i.h, crid: `${id}-test-${i.w}x${i.h}`, adm: adm(id, i.w, i.h) })),
    });
    const headers = { "content-type": "application/json", ...cors };
    if (from === "browser") headers["set-cookie"] = "ssp_uid=lab-reader; Path=/; Max-Age=86400; Secure; SameSite=None";
    if (!res.destroyed && !(tooSlow && stepping())) end.note({ back: true, status: 200, resBody: text });
    await sleep(rtt / 2);
    const late = res.destroyed || (tooSlow && stepping());
    if (!res.destroyed) reply(res, 200, headers, text);
    return end({ status: late ? 0 : 200, resHeaders: headers, resBody: text, late });
  }
  if (from === "browser" && u.pathname.includes("creative.svg")) await hold("adfile", { group: "adfile", node: id, text: GATES.adfile.today });
  await sleep(rtt);
  if (u.pathname.includes("win")) {
    reply(res, 204, cors);
    return end({ status: 204 });
  }
  if (u.pathname === "/click") {
    reply(res, 200, { "content-type": "text/html" }, `<p>Click recorded by ${cfg.name} (sandbox).</p>`);
    return end({ status: 200 });
  }
  const svg = creativeSvg(id, +u.searchParams.get("w") || 1, +u.searchParams.get("h") || 1, parseFloat(u.searchParams.get("cpm")) || 0);
  const headers = { "content-type": "image/svg+xml", "cache-control": "no-store" };
  reply(res, 200, headers, svg);
  end({ status: 200, resHeaders: headers, resBody: svg });
}

// What the normal config allows Prebid Server: 600 ms, minus its own safety margin.
const DEADLINE = 560;

/* ---------- Prebid Server (mock): fans one OpenRTB request out to the SSPs ---------- */
function askSsp(id, ask, imp, budget, times, errors, run, drop) {
  return new Promise((ok) => {
    const t0 = now();
    const headers = { host: `${id}.ssp.localhost:${PORT.ssp}`, "content-type": "application/json", "x-lab-pbs": "1", "x-lab-run": run || "" };
    let timer;
    const r = http.request({ host: "127.0.0.1", port: PORT.ssp, path: "/bid", method: "POST", headers }, async (s) => {
      const c = [];
      try { for await (const d of s) c.push(d); } catch { return ok(null); }
      if (drop) return; // in step mode this SSP is late by definition, however long the person paused
      clearTimeout(timer);
      times[id] = Math.round((now() - t0) / pace());
      const bid = JSON.parse(Buffer.concat(c)).bids.map((b, n) => ({
        id: `${id}-${n}-${ask.id}`.slice(0, 60), impid: b.impid, price: b.price, w: b.w, h: b.h, crid: b.crid,
        adomain: ["advertiser.example"], adm: b.adm, nurl: `${sspBase(id)}/win?cpm=${b.price}`, ext: { prebid: { type: "banner" } },
      }));
      ok({ seat: id, bid });
    });
    const giveUp = () => {
      budget = Math.min(budget, DEADLINE);
      times[id] = budget;
      errors[id] = [{ code: 1, message: "timeout" }];
      rec.event({ type: "late", node: id, text: `${lab.settings.ssps[id].name} missed Prebid Server's ${budget} ms budget and was dropped` });
      r.destroy();
      ok(null);
    };
    // Step mode has no running clock, so a too-slow SSP is dropped once all the others have answered.
    if (drop) drop.then(giveUp);
    else timer = setTimeout(giveUp, budget * pace());
    r.on("error", () => ok(null));
    r.end(JSON.stringify({ id: ask.id, imp, user: ask.user, regs: ask.regs, tmax: budget }));
  });
}

async function pbs(req, res) {
  const raw = await body(req);
  const end = rec.begin({ from: "ts", to: "pbs", kind: "auction", method: req.method, url: `http://127.0.0.1:${PORT.pbs}${req.url}`, reqHeaders: req.headers, reqBody: textOf(raw, "application/json") });
  if (!lab.settings.pbs) {
    await hold("pbsdown");
    const text = "Prebid Server is down (sandbox setting)";
    await sleep(30);
    reply(res, 503, { "content-type": "text/plain" }, text);
    return end({ status: 503, resBody: text });
  }
  const run = rec.current()?.id;
  await hold("pbs");
  const ask = JSON.parse(raw);
  // The step and slow builds ask with an hour to spare; the running clock still uses the normal 600 ms.
  const budget = Math.max(50, (stepping() ? ask.tmax || 600 : Math.min(ask.tmax || 600, 600)) - 40);
  const wanted = {};
  for (const imp of ask.imp || []) {
    const size = imp.banner?.format?.[0] || imp.banner || {};
    for (const id of Object.keys(imp.ext?.prebid?.bidder || {})) if (lab.settings.ssps[id]) (wanted[id] ??= []).push({ id: imp.id, w: size.w, h: size.h });
  }
  const times = {}, errors = {};
  const all = Object.entries(wanted);
  const slow = ([id]) => stepping() && lab.settings.ssps[id].ms > DEADLINE;
  const onTime = Promise.all(all.filter((x) => !slow(x)).map(([id, imp]) => askSsp(id, ask, imp, budget, times, errors, run)));
  const dropped = Promise.all(all.filter(slow).map(([id, imp]) => askSsp(id, ask, imp, budget, times, errors, run, onTime)));
  const seats = [...(await onTime), ...(await dropped)];
  await hold("bids", { run });
  const text = JSON.stringify({ id: ask.id, cur: "USD", seatbid: seats.filter(Boolean), ext: { responsetimemillis: times, errors, tmaxrequest: ask.tmax } });
  const headers = { "content-type": "application/json" };
  const late = res.destroyed;
  if (!late) reply(res, 200, headers, text);
  end({ status: late ? 0 : 200, resHeaders: headers, resBody: text, late });
}

/* ---------- GAM (mock): a small gpt.js and the ad decision ---------- */
async function gam(req, res) {
  const u = new URL(req.url, "http://x");
  const from = caller(req);
  const cors = { "access-control-allow-origin": req.headers.origin || "*", "access-control-allow-credentials": "true", "cache-control": "no-store" };
  await body(req);
  const isTag = u.pathname === "/gpt.js";
  const end = rec.begin({ from, to: "gam", kind: isTag ? "script" : "addecision", method: req.method, url: `http://${req.headers.host}${req.url}`, reqHeaders: req.headers }, u.searchParams.get("lab_run"));
  const rtt = from === "browser" ? lab.settings.rtt : 10;
  await sleep(rtt / 2 + (isTag ? 0 : 40));
  if (isTag) {
    const js = readFileSync(join(ROOT, "public/page/gpt-mock.js"), "utf8");
    const headers = { "content-type": "text/javascript", ...cors };
    end.note({ back: true, status: 200 });
    await sleep(rtt / 2);
    reply(res, 200, headers, js);
    return end({ status: 200, resHeaders: headers, resBody: js, bytes: js.length });
  }
  if (u.pathname === "/gampad/ads") {
    await hold("gam", { group: "gam", run: u.searchParams.get("lab_run") });
    const slots = JSON.parse(u.searchParams.get("slots") || "[]").map((s) => {
      const prebid = parseFloat(s.t.hb_pb) || 0;
      const adx = +(lab.settings.adx * (s.size[0] === 300 ? 0.62 : 1)).toFixed(2);
      return { id: s.id, size: s.size, winner: prebid > adx ? "prebid" : adx > 0 ? "adx" : "none", candidates: { prebid, adx }, adid: s.t.hb_adid };
    });
    const headers = { "content-type": "application/json", ...cors };
    const text = JSON.stringify({ slots });
    end.note({ back: true, status: 200, resBody: text });
    await sleep(rtt / 2);
    reply(res, 200, headers, text);
    return end({ status: 200, resHeaders: headers, resBody: text });
  }
  reply(res, 404, cors, "");
  end({ status: 404 });
}

export function startServices() {
  listen(PORT.cdn, cdn);
  listen(PORT.pbs, pbs);
  listen(PORT.ssp, ssp);
  listen(PORT.gam, gam);
  for (const s of Object.keys(PORT.origin)) listen(PORT.origin[s], origin(s));
}
