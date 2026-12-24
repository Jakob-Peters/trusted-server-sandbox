export const SCENARIOS = [
  { id: "today", site: "today", title: "Today: auction in the browser", blurb: "Prebid.js calls every SSP from the reader's phone." },
  { id: "full", site: "full", title: "Trusted Server with GAM", blurb: "The auction runs at the edge, then GAM decides." },
  { id: "nogam", site: "nogam", title: "Trusted Server without GAM", blurb: "The best bid is shown the moment it arrives. No AdX." },
  { id: "aws", site: "aws", title: "The same, on AWS", blurb: "The container edition can't stream the page yet." },
  { id: "first", site: "full", ec: "clear", title: "First visit: the ID is created", blurb: "Consent is known, but there is no Edge Cookie yet." },
  { id: "noconsent", site: "full", consent: "none", ec: "clear", title: "No consent yet", blurb: "Answer the consent notice on the page and watch what follows." },
  { id: "slow", site: "full", title: "One SSP is too slow", blurb: "Delta Media needs 1.5 seconds. The deadline is 600 ms.", settings: { ssps: { delta: { ms: 1500 } } } },
  { id: "refresh", site: "full", path: "/?lab=refresh", title: "A slot refreshes", blurb: "Two seconds after the first ad, new bids are needed." },
  { id: "cookie", site: "cookie", ec: "clear", title: "Phase 1: Edge Cookie only", blurb: "Prebid.js stays as it is. Only the ID moves to the edge." },
  { id: "down", site: "full", title: "Prebid Server is down", blurb: "What does the reader notice?", settings: { pbs: false } },
];
