// The publisher's website: a small invented news site, so there is something to put ads on.
const ARTICLES = [
  ["harbour-bridge-opens-early", "Local", "Harbour bridge opens two months early", "The new cycling bridge links the old town with the north shore."],
  ["bakery-wins-national-award", "Business", "Corner bakery wins national award", "A rye loaf baked since 1974 beat more than two hundred entries."],
  ["museum-shows-lost-maps", "Culture", "Museum shows maps thought lost for a century", "They turned up behind a cupboard during a renovation."],
  ["rowers-reach-the-final", "Sport", "Rowing club reaches its first final in 14 years", "A late sprint decided the race by less than a second."],
  ["library-stays-open-at-night", "Local", "Library stays open all night during exams", "Students asked for it. The town council agreed within a week."],
  ["old-cinema-gets-new-life", "Culture", "Old cinema gets a new life", "Volunteers have spent three winters restoring the red seats."],
];
const card = ([id, section, title, lead], i) => `<article class="card"><a href="/news/${id}/"><div class="pic p${i % 6}"></div><small>${section}</small><h2>${title}</h2><p>${lead}</p></a></article>`;
const slot = (id, kind) => `<div class="lab-ad lab-ad--${kind}"><div id="${id}"></div></div>`;
const rectangle = slot("ad-rectangle", "rect");

function article(a, i) {
  const [, section, title, lead] = a;
  const body = ["Everything on this site is invented. It exists to show how a page, its ads and the servers behind them work together.", "The text you are reading came from the publisher's server. Depending on the setup you chose, it may have reached you before the auction was over.", "Look at the ad slots while the page loads. In the dashboard you can see which request each of them is waiting for.", "Try the same page with another setup and compare the order in which things arrive."];
  return `<article class="article"><small>${section}</small><h1>${title}</h1><p class="lead">${lead}</p><div class="pic p${i % 6}"></div>${body.map((p, n) => `<p>${p}</p>${n === 1 ? rectangle : ""}`).join("")}</article>`;
}

/** Returns the HTML for a path, or null when there is no such page. */
export function page(path, head, foot) {
  const id = /^\/news\/([a-z0-9-]+)\/?$/.exec(path)?.[1], i = ARTICLES.findIndex((a) => a[0] === id);
  if (path !== "/" && i < 0) return null;
  const main = i < 0 ? `<div class="grid">${card(ARTICLES[0], 0)}${rectangle}${ARTICLES.slice(1).map((a, n) => card(a, n + 1)).join("")}</div>` : article(ARTICLES[i], i);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${i < 0 ? "The Demo Post" : ARTICLES[i][2]}</title>
${head}
</head>
<body>
<header class="site"><a href="/">The Demo Post</a><span>An invented newspaper</span></header>
${slot("ad-billboard", "board")}
<main>${main}</main>
<footer class="site">Invented content for testing. No real people, places or companies.</footer>
${foot}
</body>
</html>`;
}
