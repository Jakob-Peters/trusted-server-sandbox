// The map: cards that show the real state at a moment, and pills that travel between them.
import { nameOf, setCookies } from "./explain.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const json = (s) => { try { return JSON.parse(s); } catch { return null; } };
const HUE = { alpha: "#1d4ed8", beta: "#7c3aed", gamma: "#0f766e", delta: "#9d174d" };

// x, y, width, height in a 1200 × 540 world.
const B = [16, 36, 292, 440];
const BOX = {
  server: { browser: B, cdn: [356, 200, 118, 84], ts: [530, 150, 218, 178], origin: [806, 30, 168, 74], pbs: [806, 196, 168, 92], gam: [530, 388, 218, 130] },
  nogam: { browser: B, cdn: [356, 200, 118, 84], ts: [530, 150, 218, 178], origin: [806, 30, 168, 74], pbs: [806, 196, 168, 92] },
  today: { browser: B, cdn: [400, 30, 150, 74], origin: [660, 30, 168, 74], gam: [400, 388, 218, 130] },
  cookie: { browser: B, cdn: [356, 40, 118, 84], ts: [530, 30, 218, 144], origin: [806, 40, 168, 74], gam: [400, 388, 218, 130] },
};
const boxes = (run) => {
  const b = { ...(BOX[run.site] || BOX.server) };
  Object.keys(run.settings.ssps).forEach((id, i) => { b[id] = [1016, 118 + i * 100, 168, 74]; });
  return b;
};

/* ---------- geometry ---------- */
let box = {};
const mid = ([x, y, w, h]) => [x + w / 2, y + h / 2];
function exit(a, b) { // the point where a line from a to b leaves box a
  const [x, y] = mid(a), [tx, ty] = mid(b), dx = tx - x, dy = ty - y;
  const k = Math.min(a[2] / 2 / Math.abs(dx || 1e-6), a[3] / 2 / Math.abs(dy || 1e-6));
  return [x + dx * k, y + dy * k];
}
function route(from, to) {
  const a = box[from], b = box[to];
  if (from === "browser") { // leave the tall window at the height of the target
    const y = Math.min(a[1] + a[3] - 14, Math.max(a[1] + 14, mid(b)[1])), p = [a[0] + a[2], y];
    if (box.pbs && b[0] > 1000) return `M${p[0]} ${a[1] + a[3] - 6} C520 552 880 552 ${b[0]} ${mid(b)[1]}`; // under the other cards
    return `M${p[0]} ${y} L${b[0]} ${mid(b)[1]}`;
  }
  // To the SSP column: fan out from the right-hand side, so lines never run behind another card.
  if (from === "pbs") return `M${a[0] + a[2]} ${mid(a)[1]} L${b[0]} ${mid(b)[1]}`;
  const p = exit(a, b), q = exit(b, a);
  return `M${p[0]} ${p[1]} L${q[0]} ${q[1]}`;
}

/* ---------- what is true at time T ---------- */
const slotsOf = (h) => json(new URL(h.url).searchParams.get("slots")) || [];
function viewAt(run, T) {
  const seen = run.hops.filter((h) => h.t <= T), done = (h) => h.end != null && h.end <= T, ev = (t) => run.events.filter((e) => e.type === t && e.t <= T);
  const doc = seen.find((h) => h.kind === "document" && h.from === "browser"), v = { url: doc ? new URL(doc.url).host.replace(":8080", "") : `${run.site}.localhost`, painted: doc?.first != null && doc.first <= T, slots: {}, ssp: {} };
  const ctx = run.events.map((e) => e.type === "log" && /Consent context: jurisdiction=([^,]+), tcf=([^,]+)/.exec(e.text)).find(Boolean);
  const late = ev("consent").at(-1);
  // Its log arrives in batches, so until then the cookie on the request tells the same story.
  const atTs = doc && seen.some((h) => h.kind === "document" && h.to === "ts"), sent = /euconsent-v2=/.test(doc?.reqHeaders?.cookie || "");
  if (atTs) v.consent = late ? (/accepted/.test(late.text) ? "accepted" : "rejected") : !sent ? "not yet" : !ctx || ctx[2] === "present" ? "yes" : "unreadable";
  if (atTs) {
    const minted = seen.find((h) => h.from === "browser" && h.first != null && h.first <= T && setCookies(h).some((c) => /^ts-ec=.{10}/.test(c)));
    v.id = minted ? "just created" : /ts-ec=/.test(doc.reqHeaders?.cookie || "") ? "known" : "none";
  }
  const pbs = seen.filter((h) => h.to === "pbs").at(-1);
  if (pbs) v.auction = !done(pbs) ? "running" : pbs.status !== 200 ? "failed" : `${(json(pbs.resBody)?.seatbid || []).reduce((n, s) => n + s.bid.length, 0)} bids`;
  else if (atTs && (v.consent === "not yet" || v.consent === "rejected")) v.auction = "not allowed";
  v.pbs = !pbs ? "waiting" : v.auction === "running" ? "collecting bids" : v.auction === "failed" ? "down" : `returned ${v.auction}`;
  const bids = seen.filter((h) => h.kind === "bid"), from = pbs ? pbs.t : 0;
  for (const h of bids.filter((h) => h.t >= from - 1)) {
    const best = Math.max(0, ...(json(h.resBody)?.bids || []).map((b) => b.price));
    v.ssp[h.to] = done(h) && !h.late ? { bid: best } : { asked: true };
  }
  for (const e of ev("late")) v.ssp[e.node] = { late: true };
  const top = Object.entries(v.ssp).filter(([, s]) => s.bid).sort((a, b) => b[1].bid - a[1].bid)[0], open = Object.values(v.ssp).some((s) => s.asked);
  if (top && !open) v.ssp[top[0]].win = true;
  // The bids are "in the page" once the HTML tail, the page-bids answer or Prebid.js has delivered them.
  const inPage = (doc && done(doc) && pbs && pbs.status === 200 && pbs.t < doc.end) || seen.some((h) => h.from === "browser" && h.kind === "auction" && done(h)) || ev("bids").length > 0;
  for (const id of ["ad-billboard", "ad-rectangle"]) v.slots[id] = { state: inPage ? "bid ready" : bids.length ? "auction running" : "empty" };
  for (const h of seen.filter((h) => h.kind === "addecision")) {
    for (const s of slotsOf(h)) {
      v.slots[s.id] = { state: "GAM is deciding", bidder: s.t.hb_bidder };
      const d = done(h) && json(h.resBody)?.slots?.find((x) => x.id === s.id);
      if (d) { v.slots[s.id] = { state: "loading the ad", bidder: s.t.hb_bidder, winner: d.winner }; if (s.id === "ad-billboard" || !v.gam) v.gam = d; }
      else v.gam ??= { pending: true };
    }
  }
  if (ev("render").length) for (const s of Object.values(v.slots)) s.state = "loading the ad";
  for (const e of ev("ad")) if (e.data) v.slots[e.data.id] = { ...v.slots[e.data.id], ...(e.data.bidder ? e.data : {}), shown: true };
  return v;
}

/* ---------- cards ---------- */
function slotHtml(run, id, s, h) {
  if (s.shown) return `<div class="slot full" style="height:${h}px;background:${s.winner === "prebid" ? HUE[s.bidder] : "#5f6368"}">${esc(s.winner === "prebid" ? nameOf(run, s.bidder) : "AdX")}</div>`;
  return `<div class="slot" style="height:${h}px">${esc(s.state)}</div>`;
}
let last = "";
export function drawCards(run, T, { waiting = [], active = [] } = {}) {
  const v = viewAt(run, T), fact = (k, x) => `<div class="${x && x !== "none" ? "known" : ""}"><dt>${k}</dt><dd>${esc(x || "–")}</dd></div>`;
  const met = new Set(["browser", ...run.hops.filter((h) => h.t <= T && h.kind !== "asset").flatMap((h) => [h.from, h.to])]);
  const cls = (n, more = "") => `c ${met.has(n) || waiting.includes(n) ? "" : "dim"} ${waiting.includes(n) ? "wait" : active.includes(n) ? "on" : ""} ${more}`;
  const inner = {
    browser: () => `<div class="b__bar"><i></i><i></i><i></i><span>${esc(v.url)}</span></div><div class="b__page"><u class="t" style="width:46%"></u>${slotHtml(run, "ad-billboard", v.slots["ad-billboard"], 84)}<u class="t" style="width:88%"></u><u class="t" style="width:60%"></u><div class="b__cols"><div>${[100, 94, 98, 88, 97, 91, 70].map((w) => `<u style="width:${w}%"></u>`).join("")}</div>${slotHtml(run, "ad-rectangle", v.slots["ad-rectangle"], 122)}</div></div><div class="b__empty">The reader sees an empty window</div>`,
    cdn: () => `<b>CDN</b><small>the front door</small>`,
    ts: () => `<b>Trusted Server</b><small>${{ full: "Fastly edition", nogam: "Fastly edition", aws: "AWS edition" }[run.site] || "cookie only"}, real v1.2.0</small><dl>${fact("Consent", v.consent)}${fact("Edge Cookie", v.id)}${run.site === "cookie" ? "" : fact("Auction", v.auction)}</dl>`,
    origin: () => `<b>Publisher</b><small>the article</small>`,
    pbs: () => `<b>Prebid Server</b><small>${esc(v.pbs)}</small><small>stand-in</small>`,
    gam: () => `<b>GAM</b><small>stand-in</small><dl>${fact("Prebid bid", v.gam?.candidates ? v.gam.candidates.prebid.toFixed(2) : v.gam ? "…" : "")}${fact("AdX", v.gam?.candidates ? v.gam.candidates.adx.toFixed(2) : v.gam ? "…" : "")}</dl>`,
  };
  const html = Object.entries(box).map(([n, [x, y, w, h]]) => {
    const ssp = run.settings.ssps[n], s = v.ssp[n] || {}, at = `style="left:${x}px;top:${y}px;width:${w}px;height:${h}px"`;
    if (ssp) return `<div class="${cls(n, s.win ? "win" : s.late ? "bad" : "")}" ${at}><b>${esc(ssp.name)}</b><small>${s.late ? "too late, dropped" : s.bid ? `bids $${s.bid.toFixed(2)}${s.win ? ", best bid" : ""}` : s.asked ? "deciding…" : "not asked yet"}</small></div>`;
    return `<div class="${cls(n, n === "browser" ? `b ${v.painted ? "" : "empty"}` : "")}" ${at}>${inner[n]()}</div>`;
  });
  // Only touch cards that changed, so running animations aren't restarted.
  const key = html.join("\u0000");
  if (key === last) return;
  const host = $("cards"), old = [...host.children], next = document.createElement("div");
  next.innerHTML = html.join("");
  const fresh = [...next.children];
  if (old.length !== fresh.length) host.replaceChildren(...fresh);
  else fresh.forEach((f, i) => {
    if (old[i].outerHTML === f.outerHTML) return;
    if (old[i].className !== f.className) old[i].className = f.className;
    if (old[i].innerHTML !== f.innerHTML) old[i].innerHTML = f.innerHTML;
  });
  last = key;
}

export function drawStage(run) {
  box = boxes(run); last = "";
  const links = new Set(run.hops.filter((h) => box[h.from] && box[h.to]).map((h) => `${h.from}|${h.to}`));
  const always = run.site === "today" ? ["browser|cdn", "cdn|origin"] : ["browser|cdn", "cdn|ts", "ts|origin", ...(run.site === "cookie" ? [] : ["ts|pbs", ...Object.keys(run.settings.ssps).map((s) => `pbs|${s}`)])];
  always.forEach((l) => links.add(l));
  if (box.gam) links.add("browser|gam");
  $("lines").innerHTML = [...links].map((l) => `<path data-l="${l}" d="${route(...l.split("|"))}"/>`).join("");
  $("packets").textContent = "";
}
export function fit() {
  const s = $("stage"), k = Math.min(s.clientWidth / 1200, s.clientHeight / 540);
  $("world").style.transform = `translate(${(s.clientWidth - 1200 * k) / 2}px, ${(s.clientHeight - 540 * k) / 2}px) scale(${k})`;
}

/* ---------- travelling pills ---------- */
function text(h, back) {
  const bids = (r) => (r?.seatbid || []).reduce((n, s) => n + s.bid.length, 0);
  if (back && h.status >= 400) return "error";
  switch (h.kind) {
    case "document": return back ? (h.to === "origin" ? "article" : "page") : "GET page";
    case "auction": return h.to === "pbs" ? (back ? `${bids(json(h.resBody))} bids` : "OpenRTB") : back ? "bids" : "bids, please";
    case "bid": { const b = Math.max(0, ...(json(h.resBody)?.bids || []).map((x) => x.price)); return back ? `$${b.toFixed(2)}` : "bid request"; }
    case "addecision": { const s = slotsOf(h)[0]; return back ? (json(h.resBody)?.slots?.[0]?.winner === "prebid" ? "Prebid wins" : "AdX wins") : `hb_pb ${s?.t.hb_pb || "none"}`; }
    case "creative": return back ? "image" : "ad image";
    case "beacon": return back ? "" : h.url.includes("/win") ? "you won" : "";
    case "identity": return back ? "Edge Cookie" : "new consent";
    case "script": return /gpt/.test(h.url) ? "gpt.js" : /prebid/.test(h.url) ? "Prebid.js" : "";
    default: return "";
  }
}
const known = (h) => box[h.from] && box[h.to];
function pill(h, back) {
  const label = known(h) && text(h, back); if (!label) return null;
  const el = document.createElement("div");
  el.className = `pk ${back ? "res" : ""} ${back && (h.late || h.status >= 400) ? "bad" : ""}`;
  el.textContent = label; el.style.offsetPath = `path("${route(h.from, h.to)}")`;
  return el;
}
/** Live: one flight per request and one per answer, slow enough to follow. */
export function fly(h, back, duration = 950) {
  if (h.late && back) return;
  const el = pill(h, back); if (!el) return;
  $("packets").append(el);
  const line = document.querySelector(`#lines path[data-l="${h.from}|${h.to}"]`);
  if (!line) { const p = document.createElementNS("http://www.w3.org/2000/svg", "path"); p.dataset.l = `${h.from}|${h.to}`; p.setAttribute("d", route(h.from, h.to)); $("lines").append(p); }
  line?.classList.add("on");
  const a = el.animate([{ offsetDistance: back ? "100%" : "0%", opacity: 0 }, { opacity: 1, offset: 0.15 }, { opacity: 1, offset: 0.85 }, { offsetDistance: back ? "0%" : "100%", opacity: 0 }], { duration, easing: "cubic-bezier(.65,0,.35,1)" });
  a.onfinish = () => { el.remove(); line?.classList.remove("on"); };
}
/** Replay: every pill's place follows from the time on the slider. */
export function drawPackets(run, T, visible) {
  const live = run.hops.filter((h) => visible(h) && known(h) && T >= h.t && T <= (h.end ?? h.t));
  const host = $("packets"); host.textContent = "";
  for (const h of live) {
    // The answer lands when it really arrived: at the first bytes for a page, otherwise at the end.
    const d = Math.max(1, h.end - h.t), lands = h.first ?? h.end, leaves = Math.max(h.t + 0.3 * (lands - h.t), lands - 0.32 * d), out = Math.min(0.32 * d, leaves - h.t), back = T > leaves;
    if (T > lands || (!back && T > h.t + out)) continue;
    if (h.late && back) continue;
    const el = pill(h, back); if (!el) continue;
    const q = back ? 1 - (T - leaves) / Math.max(0.1, lands - leaves) : (T - h.t) / Math.max(0.1, out), e = q < 0.5 ? 4 * q ** 3 : 1 - (-2 * q + 2) ** 3 / 2;
    el.style.offsetDistance = `${e * 100}%`; host.append(el);
  }
  const on = new Set(live.map((h) => `${h.from}|${h.to}`));
  document.querySelectorAll("#lines path").forEach((l) => l.classList.toggle("on", on.has(l.dataset.l)));
  return [...new Set(live.flatMap((h) => [h.from, h.to]))];
}
