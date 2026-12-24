// Turns a recording into plain-language steps. Everything here is derived from recorded data, not assumed.
export const SITES = {
  today: "Today's setup", full: "Trusted Server on Fastly", nogam: "Trusted Server on Fastly, without GAM", aws: "Trusted Server on AWS", cookie: "Edge Cookie only",
};
const names = { browser: "Browser", cdn: "CDN", ts: "Trusted Server", origin: "Publisher's server", pbs: "Prebid Server", gam: "GAM" };
export const nameOf = (run, n) => names[n] || run.settings?.ssps?.[n]?.name || n;
const json = (s) => { try { return JSON.parse(s); } catch { return null; } };
export const ms = (n) => (n == null ? "–" : `${Math.round(n).toLocaleString("en")} ms`);
const list = (a) => (a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a.at(-1)}`);
export const setCookies = (h) => [].concat(h?.resHeaders?.["set-cookie"] || []);
const cookieNames = (h) => (h.reqHeaders?.cookie || "").split("; ").filter(Boolean).map((c) => c.split("=")[0]);
const isSsp = (run, n) => Boolean(run.settings?.ssps?.[n]);

const KIND = {
  document: "the page", bid: "bid request", auction: "auction", addecision: "ad decision", creative: "ad file",
  beacon: "tracking pixel", script: "script", asset: "theme file", identity: "ID request",
};
export function label(run, h) {
  let what = KIND[h.kind] || h.kind;
  if (h.kind === "auction" && h.url.includes("page-bids")) what = "bids for this page";
  if (h.kind === "beacon" && h.url.includes("/win")) what = "win notice";
  if (h.kind === "script" && h.url.includes("tsjs")) what = "Trusted Server script";
  if (h.kind === "script" && /gpt/.test(h.url)) what = "Google's ad tag (GPT)";
  if (h.kind === "script" && h.url.includes("prebid.js")) what = "Prebid.js";
  if (h.kind === "script" && h.url.includes("wrapper.js")) what = "ad wrapper";
  return `${nameOf(run, h.from)} → ${nameOf(run, h.to)}: ${what}`;
}

export function metrics(run) {
  const hops = run.hops, ev = (t) => run.events.find((e) => e.type === t);
  const doc = hops.find((h) => h.kind === "document" && h.from === "browser");
  const pbs = hops.find((h) => h.to === "pbs"), bids = hops.filter((h) => h.kind === "bid" && !h.late && h.end);
  return {
    first: doc?.first, html: doc?.end, fcp: ev("fcp")?.t, ad: ev("ad")?.t,
    bids: bids.length ? (pbs?.status === 200 ? pbs.end : Math.max(...bids.map((b) => b.end))) : null,
    direct: hops.filter((h) => h.from === "browser" && h.to !== "cdn").length,
    directBids: hops.filter((h) => h.from === "browser" && h.kind === "bid").length,
  };
}

/** Reads the decisions Trusted Server logged for the page request. */
function decisions(run) {
  const out = {};
  for (const e of run.events) {
    if (e.type !== "log") continue;
    let m;
    if (!out.jurisdiction && (m = /Consent context: jurisdiction=([^,]+), tcf=([^,]+)/.exec(e.text))) Object.assign(out, { jurisdiction: m[1], tcf: m[2], t: e.t });
    if (out.allowed == null && (m = /EC context: present=(\w+), cookie_present=(\w+), consent_allowed=(\w+)/.exec(e.text))) Object.assign(out, { present: m[1] === "true", allowed: m[3] === "true" });
  }
  return out.t == null ? null : out;
}

export function steps(run) {
  const S = [], add = (t, title, text, hop, tone) => t != null && S.push({ t, title, text, hop: hop?.id, tone });
  const hops = run.hops, viaTs = run.site !== "today", name = (n) => nameOf(run, n);
  const find = (f) => hops.find(f), ev = (type) => run.events.filter((e) => e.type === type);

  const doc = find((h) => h.kind === "document" && h.from === "browser");
  if (!doc) return S;
  const had = cookieNames(doc);
  add(doc.t, "The reader asks for the page", `The browser sends its cookies along: ${had.length ? list(had) : "none yet"}. ` +
    (viaTs ? "The domain points at the CDN, so the CDN sees every request to the site first, not only the ad traffic." : "The CDN passes the request straight on to the publisher's server."), doc);

  const toTs = find((h) => h.kind === "document" && h.to === "ts");
  if (toTs) add(toTs.t, "The CDN hands over to Trusted Server", `It adds something the browser can't be trusted to say: where the reader is (${run.settings.country}).`, toTs);

  const d = decisions(run) || (toTs && !had.includes("euconsent-v2") ? { t: toTs.t + 3, jurisdiction: ["DE", "FR"].includes(run.settings.country) ? "GDPR" : "unknown", tcf: "absent", allowed: false } : null);
  if (d && toTs) {
    // The simulator writes its log in batches, so the log's own timing can't be used. This happens before any request goes out.
    const next = hops.filter((h) => h.from === "ts" && h.t > toTs.t).map((h) => h.t);
    d.t = Math.min(toTs.t + 1, (toTs.t + Math.min(...next)) / 2);
    const gdpr = d.jurisdiction === "GDPR";
    add(d.t, "Trusted Server checks consent before anything else",
      `${gdpr ? "GDPR applies here. " : `These rules apply here: ${d.jurisdiction}. `}` +
      (d.tcf === "absent" ? "There is no consent string yet. " : d.allowed ? "The consent string allows storage and ads. " : "The consent string doesn't allow storage. ") +
      (run.site === "cookie" ? (d.allowed ? "So it may create or read the Edge Cookie." : "So no ID is created.") : find((h) => h.to === "pbs" && h.t < (doc.end ?? Infinity)) ? "So it may run the auction and use an ID." : "So there is no server-side auction and no ID. This is what a brand-new reader's first page view looks like."),
      toTs, d.allowed || !gdpr ? "good" : "warn");
  }

  const org = find((h) => h.kind === "document" && h.to === "origin");
  add(org?.t, viaTs ? "It fetches the article from the publisher" : "The publisher's server builds the page", `This took ${ms(org ? org.end - org.t : null)}. ${viaTs ? "The publisher's own server doesn't need to change." : ""}`, org);

  for (const pbs of hops.filter((h) => h.to === "pbs")) {
    const q = json(pbs.reqBody), n = q?.imp?.length || 0, gap = org ? Math.abs(pbs.t - org.t) : null, isFirst = doc.end == null || pbs.t < doc.end;
    add(pbs.t, isFirst ? "At the same moment, the auction starts" : "A new auction starts at the edge",
      `${isFirst ? `Only ${ms(gap)} apart from the page fetch, so the two overlap instead of queueing. ` : ""}One OpenRTB request covers ${n} ad slots. ` +
      (q?.user?.id ? "The Edge Cookie travels along as user.id." : "It carries no user ID" + (isFirst && !had.includes("ts-ec") ? ", because the Edge Cookie is only being created now." : had.includes("ts-ec") ? ", because Trusted Server has no record of this Edge Cookie. The local simulator forgets its records when it restarts. Run “First visit” once to fix that." : ".")), pbs);
    const out = hops.filter((h) => h.from === "pbs" && h.t >= pbs.t && h.t <= (pbs.end ?? Infinity));
    if (out.length) add(out[0].t, `Prebid Server asks ${out.length} SSPs`, `${list(out.map((h) => name(h.to)))}. Server to server, so the reader's phone sends none of these requests.`, out[0]);
    if (pbs.end != null) {
      if (pbs.status !== 200) add(pbs.end, "The auction fails quietly", "Prebid Server returned an error. Trusted Server carries on without bids, and the page still loads.", pbs, "warn");
      else {
        const res = json(pbs.resBody), all = (res?.seatbid || []).flatMap((s) => s.bid.map((b) => ({ seat: s.seat, ...b })));
        const best = all.sort((a, b) => b.price - a.price)[0], t = res?.ext?.responsetimemillis || {}, slow = Object.entries(t).sort((a, b) => b[1] - a[1])[0];
        add(pbs.end, "The bids are in", best ? `Best bid: ${name(best.seat)} at $${best.price.toFixed(2)}. The slowest SSP (${name(slow[0])}) decided the waiting time: ${ms(slow[1])}.` : "No bids came back.", pbs, "good");
      }
    }
  }
  for (const e of ev("late")) add(e.t, `${name(e.node)} is too late`, `${e.text}. A slow partner costs its own bid, not the reader's time.`, null, "warn");

  if (doc.first != null) {
    const many = (doc.chunks || []).length > 1, last = doc.chunks?.at(-1)?.t, wait = last - doc.first;
    const pbs = find((h) => h.to === "pbs" && h.t < doc.end);
    const held = pbs?.end && !many && doc.first >= pbs.end - 15;
    add(doc.first, held ? "Only now does the page start to arrive" : "The page starts to arrive",
      held ? `The AWS edition holds the whole page back until the auction is finished, so the reader waited ${ms(doc.first)} for the first byte. The Fastly edition streams it instead.`
        : many && wait > 40 && pbs ? "The article is sent right away, while the auction is still running. Only the very end of the page waits for the bids." : `First byte after ${ms(doc.first)}.`, doc, held ? "warn" : "good");
    if (many && wait > 40 && pbs) add(last, "The end of the page arrives, with the bids inside", "The winning bids are written into the HTML just before </body>. The browser never had to ask for them.", doc, "good");
  }
  const ec = setCookies(doc).find((c) => c.startsWith("ts-ec=") && !/Max-Age=0/i.test(c));
  if (ec) add((doc.first ?? doc.t) + 1, "The reader gets an Edge Cookie", `Set by the publisher's own domain, in the page response itself. It's HttpOnly, so no script on the page can read it, and it's asked to last ${Math.round(+(/Max-Age=(\d+)/i.exec(ec)?.[1] || 0) / 86400)} days.`, doc, "good");

  const gpt = find((h) => h.kind === "script" && h.from === "browser" && /gpt/.test(h.url));
  if (gpt && viaTs && gpt.to === "cdn") add(gpt.t, "Google's ad tag loads from the publisher's domain", "The page asked for securepubads.g.doubleclick.net. Trusted Server rewrote that address in the HTML and fetches the script itself.", gpt);
  for (const e of ev("cmpready")) add(e.t, "Consent is ready", viaTs && run.site !== "cookie" ? "Trusted Server didn't wait for this. It read the consent cookie when the page was requested." : "Prebid.js was waiting for this before it could ask for bids.", null);
  for (const e of ev("fcp")) add(e.t, "The reader sees the page", "First text and images are on screen.", null, "good");
  for (const e of ev("cmp")) add(e.t, "The consent notice appears", "Nothing has been stored, and no auction has run.", null);
  for (const e of ev("consent")) add(e.t, e.text, /accepted/.test(e.text) ? "Consent is known from now on, so the ID and the auction may start. It takes extra requests, which is why the first page view is the slow one." : "No ID and no auction will follow.", null);
  for (const h of hops.filter((h) => h.kind === "identity" && h.from === "browser")) add(h.t, "The page asks for an Edge Cookie", setCookies(h).some((c) => /^ts-ec=.{10}/.test(c)) ? "Trusted Server checks the new consent and creates the ID." : "Trusted Server checks consent and creates no ID.", h);
  for (const h of hops.filter((h) => h.from === "browser" && h.url.includes("page-bids"))) add(h.t, "The page asks the edge for bids", "The first response couldn't carry any, so the browser fetches them in one call to the publisher's own domain.", h);

  for (const e of ev("auction")) add(e.t, "Prebid.js starts the auction", `This happens in the browser, after the page and Prebid.js have loaded${viaTs ? ", exactly as it does today. Trusted Server doesn't touch it." : "."}`, null);
  const direct = hops.filter((h) => h.from === "browser" && h.kind === "bid");
  if (direct.length) add(Math.min(...direct.map((h) => h.t)), `The browser calls ${new Set(direct.map((h) => h.to)).size} SSPs itself`, `${list([...new Set(direct.map((h) => name(h.to)))])}. Each one is a third-party request from the reader's device, over the reader's connection.`, direct[0]);
  for (const e of ev("bids")) { const last = direct.filter((h) => h.end <= e.t + 20).at(-1); add(e.t, "The bids are in", "Prebid.js picks the best one and passes it to GAM.", last, "good"); }
  for (const e of ev("refresh")) add(e.t, "The slots refresh", viaTs && !direct.length ? "One call to the publisher's own domain replaces a full browser auction." : "The browser runs a new auction.", null);

  // Trusted Server hands the bids to GPT only after the window's load event, so slow scripts delay the ads.
  const load = ev("load")[0], call = find((h) => h.kind === "addecision"), ready = find((h) => h.to === "pbs" && h.status === 200 && h.t < doc.end);
  if (viaTs && ready && load && call && call.t - doc.end > 150) add(doc.end + 1, "The bids are here, but the ads wait", `Trusted Server holds the ad call until the page has fully loaded, scripts and images included. That took another ${ms(load.t - doc.end)}, so a heavy page still delays the ads.`, doc, "warn");
  const seen = new Set();
  for (const h of hops.filter((h) => h.kind === "addecision")) {
    const r = json(h.resBody)?.slots || [], key = Math.round(h.t / 60);
    if (seen.has(key) || seen.has(key - 1)) continue;
    seen.add(key);
    const s = r[0];
    add(h.t, "GAM makes the final decision", s ? `Same as today: the winning bid is passed along as hb_pb=${s.candidates.prebid.toFixed(2)}, and GAM compares it with AdX at ${s.candidates.adx.toFixed(2)}. ${s.winner === "prebid" ? "The bid wins." : "AdX wins."}` : "GAM compares the bids with its own demand.", h);
  }
  for (const e of ev("render")) add(e.t, "The page shows the bid right away", "No call to GAM, and no waiting for the page to finish loading. The price is that AdX and direct campaigns never got a chance to pay more.", null, "good");
  const proxied = find((h) => h.from === "browser" && h.url.includes("/first-party/proxy"));
  if (proxied) add(proxied.t, "The ad image comes from the publisher's domain", "Its address was rewritten and signed with a tstoken. Trusted Server fetches the real file, and refuses addresses it hasn't signed.", proxied);
  const win = find((h) => h.from === "browser" && h.url.includes("/win"));
  if (win) add(win.t, "The browser still tells the SSP it won", "Not everything moves to the edge: this win notice goes from the reader's browser straight to the SSP.", win);
  const ad = ev("ad")[0];
  if (ad) add(ad.t, "The first ad is visible", `${ms(ad.t)} after the reader asked for the page.`, null, "good");
  return S.sort((a, b) => a.t - b.t);
}

const HEADERS = {
  "x-ts-client-ip": "The CDN vouches for the reader's address. Trusted Server looks the country up from it.",
  "x-ts-client-ip-auth": "Proof that this really came from our CDN. (Shown here because it's a sandbox.)",
  "cloudfront-viewer-country": "The CDN says which country the reader is in. That decides which consent rules apply.",
  "x-geo-country": "The country Trusted Server used.", "x-ts-version": "The real Trusted Server build that answered.",
  "euconsent-v2": "Consent", "x-ts-ec": "The Edge Cookie value.",
};
export function headerNote(k, v) {
  if (k === "cookie" && /ts-ec=/.test(v)) return "Includes ts-ec, the Edge Cookie.";
  if (k === "cookie" && /euconsent/.test(v)) return "Includes the TCF consent string.";
  if (k === "cookie" && /ssp_uid/.test(v)) return "The SSP recognises the reader through its own third-party cookie. Safari blocks these.";
  if (k === "set-cookie" && /ts-ec=;|Max-Age=0/i.test(v)) return "The cookie is removed.";
  if (k === "set-cookie" && /ts-ec=/.test(v)) return "The new Edge Cookie. Domain is the publisher's own, and HttpOnly hides it from scripts.";
  if (k === "set-cookie" && /ssp_uid/.test(v)) return "The SSP tries to set a third-party cookie.";
  return HEADERS[k];
}

export function about(run, h) {
  const q = json(h.reqBody);
  if (h.to === "pbs" && q) return `One request for all ${q.imp?.length} slots. Look for imp (the slots), regs.gdpr, user.consent${q.user?.id ? ", user.id (the Edge Cookie)" : ""} and tmax, the ${q.tmax} ms time limit.`;
  if (h.kind === "document" && h.to === "ts") return "Open “What changed” to see what Trusted Server did to the publisher's HTML.";
  if (h.kind === "document" && h.to === "origin") return "The untouched page, as the publisher's server sends it.";
  if (h.kind === "bid") return h.late ? "This answer came too late and was thrown away." : isSsp(run, h.to) && h.from === "browser" ? "Sent by the reader's browser." : "Sent by Prebid Server, not by the reader's browser.";
  if (h.kind === "addecision") return "A local stand-in for GAM. The real one would weigh direct deals, AdX and more.";
  if (h.url.includes("/first-party/proxy")) return "tsurl is the real address. tstoken is the signature that proves Trusted Server created this link.";
  return "";
}
