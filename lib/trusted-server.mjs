// Pushes a config with the real `ts` CLI and runs the real Trusted Server v1.2.0 binary.
import { spawn, spawnSync } from "node:child_process";
import { createWriteStream, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { rec } from "./recorder.mjs";
import { CLIENT_IP_SECRET } from "./services.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const HOST = `${{ arm64: "aarch64", x64: "x86_64" }[process.arch]}-${{ darwin: "apple-darwin", linux: "unknown-linux-gnu" }[process.platform]}`;
const BIN = join(ROOT, ".toolchain/target", HOST, "release");
const UP = join(ROOT, ".toolchain/upstream");
if (!existsSync(join(BIN, "ts"))) { console.error("Trusted Server hasn't been built yet. Run ./tools/build.sh first."); process.exit(1); }
const STATE = join(ROOT, ".state");

function secrets() { // random per machine, kept so Edge Cookies stay valid across restarts
  const f = join(STATE, "secrets.json");
  if (!existsSync(f)) writeFileSync(f, JSON.stringify(Object.fromEntries(["HANDLER_PASSWORD", "PUBLISHER_PROXY_SECRET", "EC_PASSPHRASE"].map((k) => [k, randomBytes(32).toString("base64")]))), { mode: 0o600 });
  return JSON.parse(readFileSync(f));
}

// Fastly's local simulator looks reader IPs up in this table, the way Fastly's own geo data works in production.
const GEO = [["203.0.113.45", "DK", "DNK", "denmark", "copenhagen", "EU"], ["203.0.113.46", "SE", "SWE", "sweden", "stockholm", "EU"], ["203.0.113.47", "US", "USA", "united states", "nashville", "NA"], ["203.0.113.48", "BR", "BRA", "brazil", "recife", "SA"]];
const EDITIONS = { full: "fastly", nogam: "fastly", aws: "native", cookie: "native" };
const clean = (l) => l.replace(/\x1b\[[0-9;]*m/g, "");

function writeConfig(site, dir, origin, step) {
  const native = EDITIONS[site] === "native";
  const storage = (native ? 'provider = "records"\n' : "") + 'store = "trusted_server_kv"';
  let toml = readFileSync(join(ROOT, "config", site === "cookie" ? "cookie.toml" : "full.toml"), "utf8")
    .replaceAll("{{SITE}}", site).replaceAll("{{ORIGIN}}", origin).replaceAll("{{STORAGE}}", storage);
  if (site === "nogam") toml = toml.replace(/\[integrations\.gpt\][^[]*/, "");
  if (!native) toml += '\n[trusted_client_ip]\nip_header = "x-ts-client-ip"\nauth_header = "x-ts-client-ip-auth"\nshared_secret = "trusted_client_ip_shared_secret"\n';
  // Trusted Server accepts at most 60 s for the general auction limit; the page and provider limits may be longer.
  if (step) toml = toml.replace(/^timeout_ms = 600$/m, "timeout_ms = 60000").replace(/^timeout_ms = 600$/m, "timeout_ms = 3600000").replace("auction_timeout_ms = 600", "auction_timeout_ms = 3600000");
  writeFileSync(join(dir, "trusted-server.toml"), toml);
}

function writeFastlyManifest(file) {
  const all = { ...Object.fromEntries(Object.entries(secrets()).map(([k, v]) => [k.toLowerCase(), v])), trusted_client_ip_shared_secret: CLIENT_IP_SECRET };
  const base = readFileSync(join(UP, "crates/trusted-server-adapter-fastly/fastly.toml"), "utf8")
    .replace(/^[ \t]*\[\[local_server\.secret_stores\.trusted_server_secrets\]\]\n.*\n.*\n/gm, "");
  const sec = Object.entries(all).map(([k, v]) => `[[local_server.secret_stores.trusted_server_secrets]]\nkey = "${k}"\ndata = "${v}"\n`).join("\n");
  const geo = GEO.map(([ip, cc, cc3, name, city, cont]) => `[local_server.geolocation.addresses."${ip}"]\nas_name = "sandbox"\nas_number = 64500\narea_code = 0\ncity = "${city}"\nconn_speed = "broadband"\nconn_type = "wired"\ncontinent = "${cont}"\ncountry_code = "${cc}"\ncountry_code3 = "${cc3}"\ncountry_name = "${name}"\nlatitude = 0.0\nlongitude = 0.0\nmetro_code = 0\npostal_code = "0"\nproxy_description = "?"\nproxy_type = "?"\nregion = "${{ DK: "84", SE: "AB", US: "TN", BR: "PE" }[cc]}"\nutc_offset = 0\n`).join("\n");
  writeFileSync(file, `${base}\n${sec}\n[local_server.geolocation]\nformat = "inline-toml"\n[local_server.geolocation.addresses]\n${geo}`);
}

export function startTs(site, port, origin, step = false) {
  const native = EDITIONS[site] === "native", dir = join(STATE, site + (step ? "-step" : ""));
  mkdirSync(join(dir, "data"), { recursive: true });
  cpSync(join(UP, "edgezero.toml"), join(dir, "edgezero.toml"));
  for (const a of ["axum/axum.toml", "spin/spin.toml", "cloudflare/wrangler.toml", "fastly/fastly.toml"]) {
    const p = join(dir, `crates/trusted-server-adapter-${a}`);
    mkdirSync(dirname(p), { recursive: true });
    cpSync(join(UP, `crates/trusted-server-adapter-${a}`), p);
  }
  const manifest = join(dir, "crates/trusted-server-adapter-fastly/fastly.toml");
  if (!native) writeFastlyManifest(manifest);
  writeConfig(site, dir, origin, step);
  const args = ["config", "push", "--adapter", native ? "axum" : "fastly", "--local", "--no-diff", "--yes", "--manifest", join(dir, "edgezero.toml"), "--app-config", join(dir, "trusted-server.toml")];
  const push = spawnSync(join(BIN, "ts"), args, { cwd: dir, encoding: "utf8" });
  if (push.status !== 0) throw new Error(`ts config push (${site}) failed:\n${push.stdout}${push.stderr}`);

  const base = { PATH: process.env.PATH, HOME: process.env.HOME };
  // Step mode uses the same source with three time limits raised to an hour (see tools/build.sh).
  const bin = join(ROOT, ".toolchain", step ? "target-step" : "target");
  const child = native
    ? spawn(join(bin, HOST, "release/trusted-server-axum"), [], {
        cwd: dir,
        env: {
          ...base, EDGEZERO__LOGGING__LEVEL: "debug",
          EDGEZERO__ADAPTER__HOST: "127.0.0.1", EDGEZERO__ADAPTER__PORT: String(port),
          EDGEZERO__ADAPTER__CONFIG_DIR: join(dir, ".edgezero"), EDGEZERO__ADAPTER__DATA_DIR: join(dir, "data"),
          TRUSTED_SERVER__NATIVE_GEO_PROFILE_FILE: join(ROOT, "config/geo.toml"),
          ...Object.fromEntries(Object.entries(secrets()).map(([k, v]) => ["EDGEZERO__SECRETS__" + k, v])),
        },
      })
    : spawn(join(ROOT, ".toolchain/viceroy/viceroy"), ["serve", "-C", manifest, "--addr", `127.0.0.1:${port}`, join(bin, "wasm32-wasip1/release/trusted-server-adapter-fastly.wasm")], { cwd: dirname(manifest), env: base });
  const log = [], file = createWriteStream(join(dir, "server.log"));
  let buf = "";
  const onData = (d) => {
    file.write(d);
    buf += d;
    const lines = buf.split("\n");
    buf = lines.pop();
    for (const raw of lines) {
      const line = clean(raw);
      log.push(line);
      if (log.length > 4000) log.shift();
      if (!line.startsWith("tslog ::") && rec.current()?.site === site && /trusted_server|edgezero|server-side|auction|consent|EC /i.test(line)) rec.event({ type: "log", node: "ts", text: line });
    }
  };
  child.stdout.on("data", onData);
  child.stderr.on("data", onData);
  child.on("exit", (c) => c && console.error(`Trusted Server (${site}) exited with ${c}\n${log.slice(-15).join("\n")}`));
  return { child, log, port, step, edition: EDITIONS[site] };
}
