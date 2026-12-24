// The points where step mode holds a real request. `title` says what is waiting, `go` what the Next button does.
export const GATES = {
  ask: { node: "cdn", title: "The page request has reached the CDN", text: "The reader has clicked. Their window is still empty.", go: "Send it on" },
  origin: { node: "origin", title: "The publisher's server is asked for the article", text: "Trusted Server fetches it on the reader's behalf. The auction doesn't wait for this: look for the second request that is already on its way.", today: "The CDN passed the request straight through. No auction can start yet, because Prebid.js lives inside the page.", go: "Let it answer" },
  pbs: { node: "pbs", title: "Prebid Server has the auction request", text: "One request covers all the ad slots. The reader's window shows nothing of this.", go: "Ask the SSPs" },
  pbsdown: { node: "pbs", title: "Prebid Server gets the request, but it's down", text: "Watch what the reader notices.", go: "Return the error" },
  bid: { node: "", title: "An SSP has the bid request", text: "It came from Prebid Server, not from the reader's phone.", today: "It came straight from the reader's phone. Look at the page: the article is there, the ad slots are empty.", go: "Let them bid" },
  bids: { node: "pbs", title: "Prebid Server has collected the bids", text: "It's about to hand them to Trusted Server.", go: "Return the bids" },
  page: { node: "ts", title: "The article is ready to be sent", text: "Trusted Server doesn't wait for the auction before sending it. Release this and watch the page fill in while the bids are still being collected.", go: "Send the article" },
  pageaws: { node: "ts", title: "The whole page is ready, and not a moment sooner", text: "This edition kept the article back until the auction was done. The reader has been looking at an empty window all this time.", go: "Send the page" },
  pageplain: { node: "cdn", title: "The page is ready to be sent", text: "It's the publisher's own HTML, with Prebid.js in it.", go: "Send the page" },
  tail: { node: "ts", title: "The end of the page is waiting", text: "Only the last few lines were held back. They carry the winning bids. The article is already readable.", go: "Send the bids" },
  prebidjs: { node: "cdn", title: "The browser asks for Prebid.js", text: "The page can be read now, but the auction can't start until this script has arrived.", go: "Send the script" },
  identity: { node: "cdn", title: "The page asks for an Edge Cookie", text: "The reader has just accepted, so the page reports the new consent.", go: "Let it through" },
  pagebids: { node: "cdn", title: "The page asks the edge for bids", text: "The first response had none, because consent wasn't known yet.", go: "Start the auction" },
  refresh: { node: "cdn", title: "A slot refresh asks for new bids", text: "One request to the publisher's own domain. Trusted Server allows this one 60 seconds at most, so don't pause too long.", go: "Start the auction" },
  gam: { node: "gam", title: "GAM is asked to decide", text: "The best bid travels along as hb_pb. The slots on the page are still empty.", go: "Let GAM decide" },
  adfile: { node: "cdn", title: "The winning ad's image is requested", text: "GAM has decided. The browser now fetches the image through the publisher's own domain.", today: "GAM has decided. The browser now fetches the image straight from the SSP.", nogam: "The bid was in the page, so it can be shown at once. Nobody else is asked. The browser fetches the image through the publisher's own domain.", go: "Show the ad" },
};
