// Records every hop of a page view as a "run", streams it to the inspector and saves it for replay.
import { mkdirSync, readdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "runs");
mkdirSync(DIR, { recursive: true });
export const now = () => performance.timeOrigin + performance.now();
const clients = new Set();
const runs = new Map();
let current = null, seq = 0, timer = null;

// Step mode holds real requests. While something waits for the person, the recording's clock stands still.
let waiting = [], pausedAt = null;
const pauses = []; // finished pauses as [from, to]
const pausedBefore = (abs) => pauses.reduce((n, [a, b]) => n + Math.max(0, Math.min(abs, b) - a), 0) + (pausedAt != null && abs > pausedAt ? abs - pausedAt : 0);
// In slow motion everything takes `pace` times longer, so the recording divides by it again.
const since = (abs) => (current ? (abs - pausedBefore(abs) - (current.startedAt - pausedBefore(current.startedAt))) / (current.pace || 1) : 0);

for (const f of readdirSync(DIR).filter((f) => f.endsWith(".json"))) {
  try { const r = JSON.parse(readFileSync(join(DIR, f))); runs.set(r.id, r); } catch {}
}

const send = (type, data) => { const m = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`; for (const c of clients) c.write(m); };
const save = () => { clearTimeout(timer); const r = current; timer = setTimeout(() => r && writeFileSync(join(DIR, r.id + ".json"), JSON.stringify(r)), 600); };
const publicGates = () => waiting.map(({ ok, ...g }) => g);
function syncGates() {
  if (waiting.length && pausedAt == null) pausedAt = now();
  if (!waiting.length && pausedAt != null) { pauses.push([pausedAt, now()]); pausedAt = null; }
  send("gates", { run: current?.id, gates: publicGates() });
}
const slim = (r) => ({ ...r, hops: undefined, events: undefined, count: r.hops.length });

export const rec = {
  subscribe(res) { clients.add(res); res.write(`event: gates\ndata: ${JSON.stringify({ run: current?.id, gates: publicGates() })}\n\n`); res.on("close", () => clients.delete(res)); },
  list: () => [...runs.values()].sort((a, b) => b.startedAt - a.startedAt).map(slim),
  get: (id) => runs.get(id),
  clear() { for (const id of runs.keys()) rmSync(join(DIR, id + ".json"), { force: true }); runs.clear(); current = null; send("runs", []); },
  gates: publicGates,
  /** Time in the current recording, in ms, without the pauses. */
  t: () => since(now()),
  /** In step mode, waits until the inspector lets this request go on. */
  gate(g) {
    if (!current?.step || (g.run && g.run !== current.id)) return Promise.resolve();
    return new Promise((ok) => { waiting.push({ id: ++seq, t: since(now()), ...g, ok }); syncGates(); });
  },
  release({ id, all } = {}) {
    const first = id ? waiting.find((g) => g.id === id) : waiting[0];
    if (!first && !all) return;
    if (all && current) current.step = false; // let the rest of the page run freely
    const go = all ? waiting : id ? [first] : waiting.filter((g) => g === first || (g.group && g.group === first.group));
    waiting = waiting.filter((g) => !go.includes(g));
    syncGates();
    go.forEach((g) => g.ok());
  },
  start(meta) {
    const old = waiting; waiting = []; syncGates(); pauses.length = 0; old.forEach((g) => g.ok());
    current = { id: `${new Date().toISOString().replace(/[:.]/g, "-")}`, startedAt: now(), hops: [], events: [], ...meta };
    runs.set(current.id, current);
    // Keep the newest 40 recordings.
    for (const old of this.list().slice(40)) { runs.delete(old.id); rmSync(join(DIR, old.id + ".json"), { force: true }); }
    send("run", current); save();
    return current;
  },
  current: () => current,
  /** Re-anchors time zero to the moment the page request reaches the CDN. */
  zero() { if (current && !current.hops.length) { current.startedAt = now(); send("run", current); } },
  /** `from` is the run a request belongs to: leftovers from a page that was reloaded are not recorded. */
  begin(h, from) {
    if (from && from !== current?.id) return Object.assign(() => {}, { note() {} });
    if (!current) this.start({ scenario: "manual", site: "full", title: "Manual browsing" });
    const run = current, hop = { id: ++seq, t: since(now()), end: null, ...h };
    run.hops.push(hop); send("hop", { run: run.id, hop });
    const finish = (done = {}) => { Object.assign(hop, { end: run === current ? since(now()) : hop.t }, done); send("hop", { run: run.id, hop }); if (run === current) save(); return hop; };
    finish.note = (patch) => { Object.assign(hop, patch); send("hop", { run: run.id, hop }); }; // something happened, but it isn't finished
    return finish;
  },
  event(e) { // e.at is an absolute time when the source knows better than "now"
    if (!current) return;
    const ev = { id: ++seq, t: since(e.at ?? now()), ...e };
    current.events.push(ev); send("event", { run: current.id, event: ev }); save();
  },
};
