// Minimal TCF v2 core-string encoder, enough for "accept all" and "reject all" test consent.
export function tcString(accept) {
  let bits = "";
  const put = (v, n) => { bits += BigInt(v).toString(2).padStart(n, "0"); };
  const letters = (s) => [...s].forEach((c) => put(c.charCodeAt(0) - 65, 6));
  const now = Math.floor(Date.now() / 86400000) * 864000; // deciseconds, day precision as the spec asks
  const fill = (on, n, total) => { bits += (on ? "1" : "0").repeat(n) + "0".repeat(total - n); };
  put(2, 6); put(now, 36); put(now, 36);
  put(7, 12); put(1, 12); put(1, 6); letters("EN"); put(100, 12); put(5, 6);
  put(1, 1); put(0, 1);
  fill(accept, 2, 12);  // special features
  fill(accept, 11, 24); // purposes: consent
  fill(accept, 11, 24); // purposes: legitimate interest
  put(0, 1); letters("DE");
  for (let i = 0; i < 2; i++) { put(1000, 16); put(0, 1); fill(accept, 1000, 1000); } // vendors: consent, LI
  put(0, 12);
  const bytes = bits.padEnd(Math.ceil(bits.length / 8) * 8, "0").match(/.{8}/g).map((b) => parseInt(b, 2));
  return Buffer.from(bytes).toString("base64url");
}
