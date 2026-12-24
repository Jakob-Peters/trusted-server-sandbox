import { SITES, about, headerNote, label, metrics, ms, nameOf, steps } from "./explain.js";
import { drawCards, drawPackets, drawStage, fit, fly } from "./stage.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const api = (path, data) => fetch("/api/" + path, data === undefined ? {} : { method: "POST", body: JSON.stringify(data) }).then((r) => r.json());
const COLOR = { document: "#8cb8ff", auction: "#a9c7ff", bid: "#a9c7ff", identity: "#7ee2b8", consent: "#7ee2b8", addecision: "#ffffff", creative: "#5b8def", beacon: "#5b8def", script: "#5f7396", asset: "#3a4a66" };

let state, run = null, S = [], gates = [];
let live = false; // following the page as it loads, instead of replaying
let T = 0, total = 1000, playing = false, last = 0, stepAt = -2, holdUntil = 0;
let selected = null, tab = "", quiet;
const busy = new Map();

const visible = (h) => $("files").checked || !["asset", "script"].includes(h.kind) || /gpt|prebid/.test(h.url);
const mode = () => document.querySelector("[name=mode]:checked").value;

/* ---------- starting a scenario ---------- */
async function start(id) {
  // The window has to open inside the click, before anything asynchronous.
  const w = window.open("about:blank", "lab-page", "popup,width=1100,height=900");
  if (!w) { $("sub").textContent = "The browser blocked the window. Allow pop-ups for localhost:9000 and try again."; return; }
  setPlaying(false); closeDrawer();
  const r = await api("start", { scenario: id, keep: $("keep")?.checked, mode: mode() });
  state.settings = r.settings; knobs();
  w.location.href = r.url; w.focus();
}

/* ---------- following the page live ---------- */
function follow(r) {
  run = r; live = true; gliding = null; setPlaying(false); busy.clear(); S = []; stepAt = -2; $("player").hidden = true;
  $("title").textContent = r.title;
  $("sub").textContent = `${SITES[r.site]}, ${r.step ? "step by step: the real requests wait for you" : r.pace > 1 ? `loading right now, ${r.pace} times slower` : "loading at full speed"}`;
  $("stats").innerHTML = ""; drawStage(r); refresh(); runsList();
}
let queued = false;
function refresh() { // at most one redraw per frame, however many requests arrive
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    if (!run || !live) return;
    S = steps(run); measure(); rows();
    drawCards(run, Infinity, { waiting: gates.map((g) => g.node), active: [...busy.values()].flat() });
    panel();
  });
}
const es = new EventSource("/api/stream");
es.addEventListener("run", (e) => { const r = JSON.parse(e.data); if (r.pending || !r.id) return; follow(r); settle(); });
es.addEventListener("hop", (e) => {
  const { run: id, hop } = JSON.parse(e.data);
  if (run?.id !== id) return;
  const i = run.hops.findIndex((h) => h.id === hop.id), fresh = i < 0, was = run.hops[i];
  if (fresh) run.hops.push(hop); else run.hops[i] = hop;
  if (!live) return straggler();
  if (visible(hop)) {
    const flight = run.pace > 1 ? 650 : 950;
    if (fresh) fly(hop, false, flight);
    if ((hop.back && !was?.back) || (hop.end != null && !hop.back)) fly(hop, true, flight);
    busy.set(hop.id, [hop.from, hop.to]);
    setTimeout(() => { if (hop.end != null) busy.delete(hop.id); refresh(); }, 900);
  }
  refresh(); settle();
});
es.addEventListener("event", (e) => { const { run: id, event } = JSON.parse(e.data); if (run?.id !== id) return; run.events.push(event); if (!live) return straggler(); refresh(); settle(); });
// Something small arrived after the end was shown: add it without moving anything the person may be about to press.
function straggler() { const end = T >= total - 0.5 && !playing; S = steps(run); measure(); rows(); seek(end ? total : T); }
es.addEventListener("gates", (e) => { gates = JSON.parse(e.data).gates; if (live) { refresh(); settle(); } });

function settle() { // when nothing moves or waits any more, offer the replay
  clearTimeout(quiet);
  if (!live || !run) return;
  quiet = setTimeout(() => {
    if (gates.length || !run.hops.length || run.hops.some((h) => h.end == null)) return;
    const refreshDue = /lab=refresh/.test(run.hops[0].url) && !run.events.some((e) => e.type === "refresh");
    const answerDue = (run.scenario === "noconsent" || run.events.some((e) => e.type === "cmp")) && !run.events.some((e) => e.type === "consent");
    if (refreshDue || answerDue) return;
    refreshRuns(); show(run, true); // stay on the end state; the person decides what to look at again
  }, ["load", "cmpready"].every((t) => run.events.some((e) => e.type === t)) ? 1800 : 15000); // a page that is still loading can be quiet for seconds
}
const release = (d = {}) => api("release", d);

/* ---------- replaying a recording ---------- */
function measure() {
  const ends = [...run.hops.filter(visible).map((h) => h.end ?? h.t), ...run.events.filter((e) => e.type !== "log").map((e) => e.t)];
  total = Math.max(300, ...ends) * 1.03;
  // The slider skips most of the time in which nothing travels, such as waiting for a consent answer.
  const spans = [...run.hops.filter(visible).map((h) => [h.t, h.end ?? h.t]), ...run.events.filter((e) => e.type !== "log").map((e) => [e.t, e.t])].sort((a, b) => a[0] - b[0]);
  let end = 0, x = 0; axis = [[0, 0]];
  for (const [a, b] of [...spans, [total, total]]) {
    if (a > end) { x += Math.min(a - end, 60); end = a; axis.push([end, x]); }
    if (b > end) { x += b - end; end = b; axis.push([end, x]); }
  }
}
let axis = [[0, 0]]; // pairs of [time, place on the slider]
const convert = (v, i, o) => {
  const n = axis.findIndex((p) => p[i] >= v);
  if (n < 1) return n ? axis.at(-1)[o] : 0;
  const a = axis[n - 1], b = axis[n];
  return a[o] + ((v - a[i]) / (b[i] - a[i] || 1)) * (b[o] - a[o]);
};
const placeOf = (t) => convert(t, 0, 1), timeAt = (x) => convert(x, 1, 0), width = () => axis.at(-1)[1];
function show(r, atEnd) {
  run = r; live = false; S = steps(r); stepAt = -2; measure();
  $("title").textContent = r.title;
  $("sub").textContent = `${SITES[r.site]}, reader in ${r.settings.country}, ${r.settings.rtt} ms from the CDN`;
  $("player").hidden = false; drawStage(r); rows(); stats(); runsList(); seek(atEnd ? total : 0);
}
async function load(id) { const r = await api("run/" + id); if (!r.error) show(r); }
async function refreshRuns() { state.runs = (await api("state")).runs; runsList(); }

function seek(t) {
  T = Math.max(0, Math.min(total, t));
  const active = drawPackets(run, T, visible);
  drawCards(run, T, { active });
  const i = T >= total - 0.5 ? S.length : S.findLastIndex((s) => s.t <= T + 0.01); // S.length means: the end
  if (i !== stepAt) { stepAt = i; panel(); mark(S[i]?.hop); }
  $("scrub").value = (placeOf(T) / width()) * 1000; $("clock").textContent = ms(T);
  document.querySelectorAll(".hop").forEach((r) => { r.classList.toggle("future", +r.dataset.t > T); r.querySelector("u").style.left = `${(T / total) * 100}%`; });
}
function setPlaying(p) { playing = p; $("play").textContent = p ? "Pause" : "Play"; last = performance.now(); if (p) requestAnimationFrame(tick); }
function tick(now) {
  if (!playing || live) return;
  const next = timeAt(placeOf(T) + (now < holdUntil ? 0 : Math.max(0, now - last) * SLOW)), s = S.find((x) => x.t > T + 0.01);
  last = now;
  // At every step, stand still long enough to read the text, then carry on.
  if (s && next >= s.t) { seek(s.t); holdUntil = now + 1200 + s.text.length * 32; }
  else if (next !== T) seek(next);
  if (T >= total) return setPlaying(false);
  requestAnimationFrame(tick);
}
const SLOW = 0.05; // replays run 20 times slower than the real page
let gliding = null;
function glide(t) { // move to the next step with the pills in motion, in about a second
  setPlaying(false);
  const from = T, t0 = performance.now(), id = (gliding = {});
  const dur = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : Math.min(1600, 500 + Math.abs(t - from) * 6);
  const f = (n) => {
    if (gliding !== id || live) return;
    const k = dur ? Math.min(1, Math.max(0, n - t0) / dur) : 1;
    seek(from + (t - from) * k);
    if (k < 1) requestAnimationFrame(f); else gliding = null;
  };
  requestAnimationFrame(f);
}
const jump = (t) => { gliding = null; holdUntil = 0; setPlaying(false); seek(t); };
function go(d) {
  if (T >= total - 0.5 && d < 0) return jump(S.at(-1)?.t ?? 0);
  if (d > 0) { const s = S.find((x) => x.t > T + 0.01); glide(s ? s.t : total); }
  else jump(S.findLast((x) => x.t < T - 0.01)?.t ?? 0);
}

/* ---------- the panel under the map ---------- */
const block = (when, title, text, buttons, warn) => `<div class="panel__main ${warn ? "warn" : ""}"><div><p class="when">${when}</p><h3>${esc(title)}</h3><p>${esc(text)}</p></div><div class="panel__btns">${buttons}</div></div>`;
function livePanel() {
  const g = gates[0];
  if (!g) {
    const ask = run.scenario === "noconsent" && run.events.some((e) => e.type === "cmp") && !run.events.some((e) => e.type === "consent"), now = S.at(-1);
    if (ask) return block("Your turn", "Answer the consent notice on the page", "Accept or reject in the other window. What happens next depends on you.", "");
    return block(now ? ms(now.t) : "Starting", now?.title || "Waiting for the page", now?.text || "", "", now?.tone === "warn");
  }
  const same = g.group ? gates.filter((x) => x.group === g.group) : [g], others = gates.filter((x) => !same.includes(x)), bids = same.length > 1 && g.key === "bid";
  const firsts = others.filter((x, i, a) => !x.group || a.findIndex((y) => y.group === x.group) === i);
  const chip = (x, t) => `<button type="button" data-gate="${x.id}">${esc(t)}</button>`;
  return block("Waiting for you", bids ? `${same.length} SSPs have the bid request` : g.title, g.text, `<button type="button" id="free">Let the rest run</button><button type="button" class="go" id="release">${esc(g.go)}</button>`) +
    (bids ? `<div class="also">Or one at a time: ${same.map((x) => chip(x, nameOf(run, x.node))).join("")}</div>` : "") +
    (firsts.length ? `<div class="also">Also waiting right now, in any order you like: ${firsts.map((x) => chip(x, x.key === "bid" ? "The SSPs have the bid requests" : x.title)).join("")}</div>` : "");
}
function panel() {
  const el = $("panel");
  if (live) {
    const html = livePanel();
    if (el.dataset.html === html) return;
    const focus = document.activeElement?.id;
    el.innerHTML = html; el.dataset.html = html;
    if (focus) $(focus)?.focus();
    return;
  }
  const s = S[stepAt], focus = el.contains(document.activeElement) ? document.activeElement.id : "";
  el.dataset.html = "";
  if (stepAt === S.length) el.innerHTML = block("Done", "That was the whole page view", "Slide the bar to go back to any moment and watch the requests move.", `<button type="button" id="prev">Back</button><button type="button" class="go" id="replay">Replay slowly</button>`);
  else el.innerHTML = block(s ? `Step ${stepAt + 1} of ${S.length}` : "Start", s?.title || "Ready to replay", s?.text || "Slide the bar to move the requests yourself, or press Play.", `${s?.hop ? `<button type="button" data-hop="${s.hop}">See the raw request</button>` : ""}<button type="button" id="prev">Back</button><button type="button" class="go" id="next">Next</button>`, s?.tone === "warn");
  if (focus) $(focus)?.focus();
}

/* ---------- key figures, against the latest "today" recording ---------- */
async function stats() {
  const me = run;
  if (run.stepped || run.pace > 1) { $("stats").innerHTML = `<div><dt>Recorded ${run.stepped ? "step by step" : "in slow motion"}</dt><dd><small>Use Full speed to compare timings</small></dd></div>`; return; }
  const m = metrics(run), against = run.site === "nogam" ? "full" : "today", ref = state.runs.find((r) => r.scenario === against && !r.stepped && !(r.pace > 1) && r.count && r.id !== run.id);
  const base = run.site !== "today" && ref ? metrics(await api("run/" + ref.id)) : null;
  if (me !== run || live) return;
  const cell = (name, v, b, f = ms) => `<div><dt>${name}</dt><dd>${v == null ? "none" : f(v)}${b != null ? `<small>${against === "full" ? "with GAM" : "today"} ${f(b)}</small>` : ""}</dd></div>`;
  $("stats").innerHTML = cell("First byte", m.first, base?.first) + cell("Page visible", m.fcp, base?.fcp) + cell("First ad", m.ad, base?.ad) + cell("Browser → ad tech", m.direct, base?.direct, (n) => `${n} calls`);
}

/* ---------- list of requests ---------- */
function rows() {
  const list = run.hops.filter(visible).sort((a, b) => a.t - b.t || a.id - b.id), pane = $("rows").parentElement;
  $("rows").innerHTML = list.map((h) => {
    const w = ((h.end ?? total) - h.t) / total;
    return `<button type="button" class="hop" data-hop="${h.id}" data-t="${h.t}" aria-current="${h.id === selected}"><span>${esc(label(run, h))}</span><div class="bar"><i style="left:${(h.t / total) * 100}%;width:${w * 100}%;background:${h.late ? "var(--bad)" : COLOR[h.kind]};${h.end == null ? "opacity:.35" : ""}"></i><u ${live ? "hidden" : ""}></u></div><em>${h.late ? "late" : h.end == null ? "…" : ms(h.end - h.t)}</em></button>`;
  }).join("");
  if (live && pane.open) pane.scrollTop = pane.scrollHeight;
}
function mark(id) {
  document.querySelectorAll(".hop").forEach((r) => { const on = +r.dataset.hop === id; r.setAttribute("aria-current", on); if (on && $("rows").parentElement.open) r.scrollIntoView({ block: "nearest" }); });
}

/* ---------- raw request ---------- */
const pretty = (s) => { try { return JSON.stringify(JSON.parse(s), null, 2); } catch { return s; } };
function headers(h) {
  const items = Object.entries(h || {}).flatMap(([k, v]) => [].concat(v).map((x) => ({ k, v: x, note: headerNote(k, x) }))).sort((a, b) => !!b.note - !!a.note);
  return items.length ? `<div class="kv">${items.map((x) => `<div class="${x.note ? "hot" : ""}"><b>${esc(x.k)}</b><code>${esc(x.v)}</code>${x.note ? `<small>${esc(x.note)}</small>` : ""}</div>`).join("")}</div>` : `<p>None.</p>`;
}
function diff(a, b) { // line diff, with everything unchanged folded away
  const A = a.split("\n"), B = b.split("\n"), n = A.length, m = B.length, L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = [], cut = (s) => esc(s.length > 700 ? s.slice(0, 700) + " …" : s);
  let i = 0, j = 0, same = 0;
  const fold = () => { if (same) out.push(`<s>${same} unchanged line${same > 1 ? "s" : ""}</s>`); same = 0; };
  while (i < n || j < m) {
    if (i < n && j < m && A[i] === B[j]) { same++; i++; j++; }
    else if (j < m && (i === n || L[i][j + 1] >= L[i + 1][j])) { fold(); out.push(`<ins>+ ${cut(B[j++])}</ins>`); }
    else { fold(); out.push(`<del>- ${cut(A[i++])}</del>`); }
  }
  fold();
  // Long runs of added lines (Trusted Server's own helper script) fold away, so the interesting lines stay in view.
  const short = [];
  for (let k = 0; k < out.length;) {
    let e = k; while (e < out.length && out[e].startsWith("<ins>")) e++;
    if (e - k > 12) { short.push(...out.slice(k, k + 3), `<details><summary>${e - k - 5} more added lines</summary>${out.slice(k + 3, e - 2).join("")}</details>`, ...out.slice(e - 2, e)); k = e; }
    else { short.push(...out.slice(k, Math.max(e, k + 1))); k = Math.max(e, k + 1); }
  }
  return short.join("");
}
function open(id) {
  const h = run?.hops.find((x) => x.id === id);
  if (!h) return;
  selected = id; mark(id);
  const before = h.kind === "document" && h.to === "ts" && h.resBody && run.hops.find((x) => x.kind === "document" && x.to === "origin" && x.resBody);
  const logs = h.to === "ts" ? run.events.filter((e) => e.type === "log" && e.t >= h.t - 2 && e.t <= (h.end ?? Infinity) + 5) : [];
  const tabs = {
    ...(before ? { "What changed": () => `<pre class="diff">${diff(before.resBody, h.resBody)}</pre>` } : {}),
    ...(h.reqBody ? { Sent: () => `<pre>${esc(pretty(h.reqBody))}</pre>` } : {}),
    ...(h.resBody ? { Returned: () => `<pre>${esc(pretty(h.resBody))}</pre>` } : {}),
    "Headers sent": () => headers(h.reqHeaders), "Headers back": () => headers(h.resHeaders),
    ...(logs.length ? { "Its own log": () => `<pre>${logs.map((e) => esc(e.text.replace(/^\S+Z\s+/, ""))).join("\n\n")}</pre>` } : {}),
  };
  if (!tabs[tab]) tab = Object.keys(tabs)[0];
  const status = h.end == null ? "Still waiting" : h.late ? `<span class="badt">Too late, dropped</span>` : h.status >= 400 ? `<span class="badt">Failed (${h.status})</span>` : `<span class="good">OK (${h.status})</span>`;
  $("drawer").hidden = false;
  $("drawer").innerHTML = `<div class="drawer__head"><div><p class="route">${esc(nameOf(run, h.from))} → ${esc(nameOf(run, h.to))}</p><h2>${esc(label(run, h).split(": ")[1].replace(/^./, (c) => c.toUpperCase()))}</h2></div><button type="button" id="close">Close</button></div>` +
    `<p>${status}, started at ${ms(h.t)}${h.end == null ? "" : `, took ${ms(h.end - h.t)}`}${h.bytes ? `, ${(h.bytes / 1024).toFixed(1)} KB` : ""}</p>${about(run, h) ? `<p>${esc(about(run, h))}</p>` : ""}<code>${esc(h.method)} ${esc(h.url)}</code>` +
    `<div class="tabs" role="tablist">${Object.keys(tabs).map((t) => `<button type="button" role="tab" aria-selected="${t === tab}" data-tab="${t}">${t}</button>`).join("")}</div><div>${tabs[tab]()}</div>`;
}
function closeDrawer() { $("drawer").hidden = true; selected = null; }

/* ---------- side panel ---------- */
function runsList() {
  $("runs").innerHTML = state.runs.filter((r) => r.count).map((r) => `<li><button type="button" data-run="${esc(r.id)}" aria-current="${r.id === run?.id}"><span>${esc(r.title)}</span><time>${new Date(r.startedAt).toLocaleTimeString("da-DK", { hour: "2-digit", minute: "2-digit" })}</time></button></li>`).join("") || `<li class="hint">None yet.</li>`;
}
function knobs() {
  const s = state.settings, keep = $("keep")?.checked;
  const r = (path, name, val, max, step, unit) => `<label class="row">${esc(name)} <output>${val}${unit}</output><input type="range" name="${path}" data-k="${path}" data-u="${unit}" min="0" max="${max}" step="${step}" value="${val}"></label>`;
  $("knobs").innerHTML =
    `<label class="check"><input type="checkbox" id="keep" ${keep ? "checked" : ""}> Use these in the next run</label>` +
    `<label>Reader's country <select name="country" data-k="country">${[["DK", "Denmark"], ["SE", "Sweden"], ["US", "USA (Tennessee)"], ["BR", "Brazil"]].map(([v, n]) => `<option value="${v}" ${v === s.country ? "selected" : ""}>${n}</option>`).join("")}</select></label>` +
    r("rtt", "Reader's network delay", s.rtt, 400, 10, " ms") + r("originMs", "Publisher's server", s.originMs, 1500, 20, " ms") + r("adx", "AdX price", s.adx, 6, 0.1, " $") +
    Object.entries(s.ssps).map(([id, x]) => r(`ssps.${id}.ms`, `${x.name}, response time`, x.ms, 2000, 10, " ms") + r(`ssps.${id}.cpm`, `${x.name}, bid`, x.cpm, 8, 0.05, " $")).join("") +
    `<label class="check"><input type="checkbox" data-k="pbs" ${s.pbs ? "checked" : ""}> Prebid Server is running</label>`;
}
$("knobs").addEventListener("input", (e) => { const o = e.target.closest("label")?.querySelector("output"); if (o) o.textContent = e.target.value + e.target.dataset.u; });
$("knobs").addEventListener("change", async (e) => {
  const k = e.target.dataset.k;
  if (!k) return;
  const v = e.target.type === "checkbox" ? e.target.checked : e.target.type === "range" ? +e.target.value : e.target.value;
  state.settings = await api("settings", k.split(".").reduceRight((acc, key) => ({ [key]: acc }), v));
  $("keep").checked = true;
});
function modeChanged() {
  $("modeHint").textContent = { slow: "The real page loads 20 times slower. Reload it as often as you like and watch both windows.", step: "You release each request from here. The real page waits in the other window.", live: "The real page loads at full speed. Slide the bar afterwards to see what happened." }[mode()];
  api("mode", { mode: mode() }); // so a reload of the page follows the same choice
  try { localStorage.setItem("mode", mode()); } catch {}
}

/* ---------- wiring ---------- */
const ACTIONS = {
  release: () => release(), free: () => release({ all: true }), replay: () => { jump(0); setPlaying(true); },
  next: () => go(1), prev: () => go(-1), close: closeDrawer,
  play: () => { if (T >= total - 0.5) jump(0); setPlaying(!playing); },
  clear: async () => { await api("clear", {}); location.reload(); },
};
document.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  const d = b.dataset;
  if (d.start) start(d.start);
  else if (d.run) { setPlaying(false); closeDrawer(); load(d.run); }
  else if (d.hop) { setPlaying(false); open(+d.hop); }
  else if (d.tab) { tab = d.tab; open(selected); }
  else if (d.gate) release({ id: +d.gate });
  else ACTIONS[b.id]?.();
});
$("scrub").addEventListener("input", (e) => { if (run) jump(+e.target.value >= 1000 ? total : timeAt((e.target.value / 1000) * width())); });
$("files").onchange = () => { if (!run) return; if (live) refresh(); else { const t = T; measure(); rows(); seek(t); } };
$("mode").onchange = modeChanged;
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeDrawer();
  if (!run || /INPUT|SELECT|SUMMARY/.test(e.target.tagName)) return;
  if (e.key === "ArrowRight") { e.preventDefault(); if (live) { if (gates.length) release(); } else go(1); }
  if (e.key === "ArrowLeft" && !live) go(-1);
  if (e.key === " " && e.target.tagName !== "BUTTON" && !live) { e.preventDefault(); $("play").click(); }
});
new ResizeObserver(fit).observe($("stage"));

state = await api("state");
gates = state.gates;
let saved = "slow";
try { saved = localStorage.getItem("mode") || saved; } catch {}
document.querySelector(`[name=mode][value=${saved}]`).checked = true;
modeChanged();
const card = (s) => `<button type="button" class="sc" data-start="${s.id}"><b>${esc(s.title)}</b><span>${esc(s.blurb)}</span></button>`;
$("scenarios").innerHTML = `${state.scenarios.slice(0, 3).map(card).join("")}<details><summary>More situations to try</summary>${state.scenarios.slice(3).map(card).join("")}</details>`;
knobs(); runsList();
const now = state.current ? await api("run/" + state.current) : null, active = gates.length || now?.hops?.some((h) => h.end == null) ? now : null, latest = state.runs.find((r) => r.count);
if (active && !active.error) { follow(active); settle(); }
else if (latest) load(latest.id);
else $("panel").innerHTML = block("", "Start with “Today”", "Go through it step by step, then do the same with Trusted Server. The difference is easiest to see in that order.", "");
