# Trusted Server sandbox

See what changes when the ad auction moves from the reader's browser to the CDN.

This runs the real [IAB Tech Lab Trusted Server](https://github.com/IABTechLab/trusted-server) v1.2.0 on your own machine, in front of a small invented news site. A dashboard shows every request as it happens. You can slow the page down, or hold each request and release it yourself.

![One page view through Trusted Server, from the request to the ad](docs/flow.gif)

The dashboard shows the same flow with real requests:

![The dashboard](docs/dashboard.jpg)

## Start

You need Node 22 or newer, git, curl, perl and a C compiler (on macOS: `xcode-select --install`).

    git clone https://github.com/Jakob-Peters/trusted-server-sandbox
    cd trusted-server-sandbox
    ./tools/build.sh    # once; downloads and builds Trusted Server, 10 to 20 minutes, about 9 GB
    ./run.sh            # then open http://localhost:9000

Everything is installed inside the folder, and only your own machine can reach it. `Ctrl+C` stops it. Built and tested on macOS with Apple silicon and Chrome. The build script also covers Intel Macs and Linux, but that is untested.

## Use

Pick a scenario. The site opens in its own window: put the two side by side. Keep the site visible: browsers pause hidden pages, and Trusted Server then waits with the GAM call.

- **Slow:** the real page loads 20 times slower. Works on every reload.
- **Step:** every request waits until you release it, and the page is frozen in exactly that state.
- **Full speed:** use this to compare timings.

Afterwards, slide the bar to move the requests back and forth, or press Replay slowly.

| Address | Setup |
| --- | --- |
| today.localhost:8080 | Prebid.js runs the auction in the browser |
| full.localhost:8080 | Trusted Server, Fastly edition, with GAM |
| nogam.localhost:8080 | The same, but the page shows the best bid itself and never calls GAM |
| aws.localhost:8080 | Trusted Server, native edition for containers |
| cookie.localhost:8080 | Only the Edge Cookie. Prebid.js is untouched |

## What is real

| Real | Stand-in |
| --- | --- |
| Trusted Server v1.2.0: the Fastly edition in Fastly's local simulator, and the native edition | The CDN, Prebid Server, the four SSPs, GAM and its `gpt.js` |
| Prebid.js with four test adapters | The consent notice, which stores a valid TCF string |

Prices, companies and response times are made up, and the network delays are simulated. Use it to understand the order of things, not to predict revenue or speed.

Step and Slow use a second build of the same source in which three time limits (15 s and 60 s) are one hour. Full speed uses the unmodified release.

## Things you can see here

- The Fastly edition sends the article while the auction is still running. The native edition holds the whole page until the auction is done.
- The bids arrive in the last lines of the page, just before `</body>`.
- With GAM, Trusted Server waits for the page to finish loading before it makes the ad call. Without GAM, the ad can be shown as soon as the bids arrive, but AdX and direct campaigns can't compete.
- A new reader's first page view has no server-side auction, because consent isn't known yet.

## Files

- `config/`: the Trusted Server settings, in its own format
- `lib/scenarios.mjs`: the scenarios. `lib/gates.mjs`: where Step pauses. `lib/services.mjs`: the stand-ins
- `public/inspector/`: the dashboard. `public/page/`: what runs on the site
- `runs/`: the last 40 recordings (not in git; they contain your local cookies)

## Licence

MIT, see `LICENSE`. Trusted Server is downloaded, not included; it is Apache 2.0. `vendor/prebid.js` is a bundle of Prebid.js, Apache 2.0, see `vendor/LICENSE`.

This is an independent project. It is not affiliated with or endorsed by IAB Tech Lab, Prebid.org, Google, Fastly or AWS.
