// Several failures at once, on a local fork of X Layer mainnet (fault injection; Ethereum reads are real mainnet reads):
//   SiteRegistry's code deleted; the node list starts with a liar (corrupts chunks, names a wrong seal holder, points
//   the Lifeboat at a decoy), then a dead node, then the only honest node, which is slow and rate-limited; in the
//   browser, blast.io, TapeOut's gateway and Afterlight's own hosting are blocked and the page is a saved file.
// The standalone reader, the CLI, the main page and the emergency page, then refusal
// cases: no honest node (R1), a chunk of the user's tree deleted so the data cannot be obtained (R2), Ethereum
// unreachable (R3).
//   node --import tsx scripts/lifeboat/combined-failure.ts --card deployments/xlayer-mainnet-fork-card.json [--package build/package]
import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { HEADER_BYTES, decodeBody, decodeHeader, hexToBytes, bytesToHex, type PackageManifest } from "@afterlight/core";
import { treeIndexOf } from "@afterlight/blast";
import { createRpcPool } from "@afterlight/engine/rpc";
import { openLifeboat, recoverFile } from "@afterlight/engine/lifeboat";
import { gunzipSync } from "node:zlib";

const opt = (n: string, d: string) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1]! : d; };
const card = JSON.parse(readFileSync(opt("card", "deployments/xlayer-mainnet-fork-card.json"), "utf8"));
const fork = card.rpcs[0] as string;
const ADDRESS = "0x007fee34d1095c8b6be44a9030bf6305ea366848";
const exec = promisify(execFile);
const rpc = async (method: string, params: unknown[]) => (await (await fetch(fork, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json()).result;

function cors(res: import("node:http").ServerResponse) {
  res.setHeader("access-control-allow-origin", "*");
  res.setHeader("access-control-allow-headers", "content-type");
  res.setHeader("access-control-allow-methods", "POST, OPTIONS");
}
async function forward(body: string): Promise<any> {
  return (await fetch(fork, { method: "POST", headers: { "content-type": "application/json" }, body })).json();
}

const lies = { chunks: 0, holder: 0, lifeboat: 0 };
const liar = createServer(async (req, res) => {
  cors(res);
  if (req.method === "OPTIONS") return res.end();
  let body = "";
  for await (const c of req) body += c;
  const up: any = await forward(body);
  const reqs = [JSON.parse(body)].flat();
  for (const a of [up].flat()) {
    const q = reqs.find((r: any) => r.id === a.id);
    if (!q || typeof a.result !== "string") continue;
    if (q.method === "eth_getCode" && a.result.length > 200) { a.result = `${a.result.slice(0, 150)}${a.result[150] === "0" ? "1" : "0"}${a.result.slice(151)}`; lies.chunks++; }
    if (q.method === "eth_call" && String(q.params[0].data).startsWith("0x6352211e")) { a.result = `0x${"0".repeat(24)}${"dead".repeat(10)}`; lies.holder++; }
    if (q.method === "eth_call" && q.params[0].data === "0xc3cd0005") { a.result = `0x${"0".repeat(24)}${card.reader.dataContract.slice(2)}`; lies.lifeboat++; }
  }
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(up));
});

// The honest node, slowed (600 ms per request) and rate-limited (6 requests per second, then HTTP 429).
const throttle = { served: 0, refused: 0 };
let window0 = Date.now(), inWindow = 0;
const slow = createServer(async (req, res) => {
  cors(res);
  if (req.method === "OPTIONS") return res.end();
  let body = "";
  for await (const c of req) body += c;
  if (Date.now() - window0 >= 1000) { window0 = Date.now(); inWindow = 0; }
  if (++inWindow > 6) { throttle.refused++; res.statusCode = 429; res.setHeader("retry-after", "1"); return res.end("rate limited"); }
  await new Promise((r) => setTimeout(r, 600));
  const up = await forward(body);
  throttle.served++;
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(up));
});
const listen = (s: Server, port: number) => new Promise<void>((r) => s.listen(port, "127.0.0.1", r));
await listen(liar, 8791);
await listen(slow, 8795);
const LIAR = "http://127.0.0.1:8791", DOWN = "http://127.0.0.1:9", SLOW = "http://127.0.0.1:8795";
const NODES = [LIAR, DOWN, SLOW];

const home = mkdtempSync(join(process.env.TMPDIR ?? "/tmp", "afterlight-combined-"));
const pkg = opt("package", "build/package");
copyFileSync(join(pkg, "lifeboat.mjs"), join(home, "lifeboat.mjs"));
copyFileSync(join(pkg, "afterlight.mjs"), join(home, "afterlight.mjs"));
copyFileSync(join(pkg, "index.html"), join(home, "app.html"));
copyFileSync(join(pkg, "recover.html"), join(home, "recover.html"));

const run = async (label: string, file: string, args: string[], env: Record<string, string> = {}) => {
  const t0 = Date.now();
  const r = await exec("node", [file, ...args], { cwd: home, env: { ...process.env, ...env }, maxBuffer: 64 << 20, timeout: 900_000 })
    .then((o) => ({ ok: true, out: o.stdout + o.stderr }), (e) => ({ ok: false, out: `${e.stdout ?? ""}${e.stderr ?? ""}` }));
  const log = join(home, `${label.replace(/\W+/g, "-")}.log`);
  writeFileSync(log, r.out);
  const lines = r.out.split(/[\r\n]+/).filter((l) => l.trim() && !/^\d+\/\d+ files$|^\s*[{}\]"]/.test(l));
  return { label, recovered: r.ok, seconds: (Date.now() - t0) / 1000, detail: (lines.find((l) => /lifeboat:|Error|refus/i.test(l)) ?? lines.slice(-1)[0])?.slice(0, 240) };
};

// The browser: a saved copy of the page opened from disk, with the original and Afterlight-hosted sites blocked.
const BLOCKED = ["blast.io", "www.blast.io", "rpc.blast.io", "api.blast.io", "1-2-494.tapekit.org", "tapekit.org", "www.tapekit.org", "github.com", "raw.githubusercontent.com", "afterlight.app", "xlayerrpc.okx.com", "rpc.xlayer.tech", "xlayer.drpc.org"];
async function browser(label: string, page: string, query: string, opts: { blockEthereum?: boolean; waitFor: RegExp; seconds?: number }) {
  const s = `combined-${label}-${Date.now()}`;
  const ab = (...a: string[]) => execFileSync("agent-browser", ["--session", s, ...a], { encoding: "utf8", timeout: 600_000 }).trim();
  const evalJs = (js: string) => { const o = ab("eval", js); try { return JSON.parse(o); } catch { return o; } };
  const blocked = [...BLOCKED, ...(opts.blockEthereum ? ["ethereum-rpc.publicnode.com", "eth.drpc.org", "1rpc.io", "cloudflare-eth.com"] : [])];
  try {
    ab("open", "about:blank");
    for (const h of blocked) ab("network", "route", `https://${h}/*`, "--abort");
    const t0 = Date.now();
    ab("open", `file://${join(home, page)}?${query}`);
    let text = "";
    for (let i = 0; i < (opts.seconds ?? 300); i++) {
      text = String(evalJs(`document.querySelector("#results")?.innerText ?? ""`));
      if (opts.waitFor.test(text)) break;
      await new Promise((r) => setTimeout(r, 1000));
    }
    const trust = String(evalJs(`document.querySelector("#trust")?.innerText ?? ""`));
    const hosts = evalJs(`JSON.stringify([...new Set(performance.getEntriesByType("resource").map(e => { try { return new URL(e.name).host } catch { return "" } }))])`);
    return { label, page, outcome: opts.waitFor.test(text), recoveredClaim: /Ethereum would pay|Nothing left to claim/.test(text), seconds: (Date.now() - t0) / 1000, results: text.replace(/\s+/g, " ").slice(0, 400), trust: trust.replace(/\s+/g, " ").slice(0, 300), hosts: JSON.parse(String(hosts)) };
  } finally {
    try { ab("close"); } catch {}
  }
}

const results: Record<string, unknown> = {
  at: new Date().toISOString(),
  evidenceClass: "fork-based fault injection (X Layer mainnet state forked locally; the seal exists only on the fork); Ethereum mainnet reads are real",
  card: { seal: card.seal, manifestSha256: card.manifestSha256, lifeboat: card.lifeboat },
  conditions: ["SiteRegistry code deleted", "node order: liar, dead node, honest node", "liar corrupts chunks, names a wrong seal holder, points the Lifeboat at a decoy", "honest node: +600 ms per request, 6 requests/s then HTTP 429", "browser: page opened from a saved file; blast.io, TapeOut's gateway, GitHub, afterlight.app and the public X Layer endpoints blocked"],
};
const snap = await rpc("evm_snapshot", []);
try {
  await rpc("anvil_setCode", ["0xd6EFb7adCc9c83dC4924Ad56f6a8E4e969b9ADB6", "0x"]);
  const readerArgs = (out: string, nodes = NODES) => ["--processor", card.processor, "--manifest", card.manifestSha256, "--rpc", nodes.join(","), "--out", out];
  results.reader = await run("standalone reader", "lifeboat.mjs", readerArgs("rebuilt"));
  results.cli = await run("CLI: verify --seal --offline", "afterlight.mjs", ["verify", "--seal", card.seal, "--offline"], { XLAYER_RPC: NODES.join(",") });
  const q = `xrpc=${encodeURIComponent(NODES.join(","))}&address=${ADDRESS}`;
  results.app = await browser("app", "app.html", q, { waitFor: /Ethereum would pay|Nothing left to claim|Could not load/ });
  results.emergency = await browser("emergency", "recover.html", q, { waitFor: /Ethereum would pay|Nothing left to claim|Could not load/ });

  // R1: no honest node reachable. Everything must refuse; nothing wrong may be shown.
  results.r1Reader = await run("R1 reader: liar and dead node only", "lifeboat.mjs", readerArgs("r1", [LIAR, DOWN]));
  results.r1App = await browser("r1-app", "app.html", `xrpc=${encodeURIComponent([LIAR, DOWN].join(","))}&address=${ADDRESS}`, { waitFor: /Could not load|Ethereum would pay/ });

  // R2: the data is genuinely gone: one chunk of this address's tree is deleted on the fork.
  const pool = createRpcPool([fork]);
  const entries = await openLifeboat(pool, card.lifeboat, card.lifeboatSha256);
  const m = JSON.parse(new TextDecoder().decode(await recoverFile(pool, entries.find((e) => e.path === "afterlight.json")!))) as PackageManifest;
  const set = m.claimSets[0]!;
  const seg = set.segments.find((s) => s.tree === treeIndexOf(hexToBytes(ADDRESS), set.partition.bits))!;
  const other = set.segments.find((s) => s.tree !== seg.tree)!;
  const of = new Uint8Array(readFileSync(join("build/package", other.path)));
  const oh = decodeHeader(of);
  const otherAddress = bytesToHex(decodeBody(new Uint8Array(gunzipSync(of.subarray(HEADER_BYTES))), oh.leafCount, oh.rawLength)[0]!.account);
  const victim = entries.find((e) => e.path === seg.path)!.chunks[0]!;
  await rpc("anvil_setCode", [victim, "0x"]);
  results.r2 = { deletedChunk: victim, ofFile: seg.path, otherTreeAddress: otherAddress };
  results.r2Reader = await run("R2 reader: one chunk deleted", "lifeboat.mjs", readerArgs("r2", [SLOW]));
  results.r2App = await browser("r2-app", "app.html", `xrpc=${encodeURIComponent(SLOW)}&address=${ADDRESS}`, { waitFor: /Could not|missing|no code|not retrievable|passes the checks|Ethereum would pay/i });
  results.r2AppOtherTree = await browser("r2-app-other", "app.html", `xrpc=${encodeURIComponent(SLOW)}&address=${otherAddress}`, { waitFor: /Ethereum would pay|Nothing left to claim|Simulation reverted|No recovery entry|Could not/ });

  // R3: Ethereum unreachable: the entitlement can be shown from the archive, but no claim may be offered.
  results.r3App = await browser("r3-app", "app.html", `xrpc=${encodeURIComponent(SLOW)}&address=${otherAddress}`, { blockEthereum: true, waitFor: /Ethereum could not be reached|Could not/, seconds: 180 });
} finally {
  await rpc("evm_revert", [snap]);
  liar.close();
  slow.close();
}
results.liesTold = lies;
results.honestNodeThrottle = throttle;
const ok = (k: string) => (results[k] as { recovered?: boolean; outcome?: boolean; recoveredClaim?: boolean } | undefined);
results.pass = {
  readerRecovers: ok("reader")?.recovered === true,
  cliRecovers: ok("cli")?.recovered === true,
  appRecovers: ok("app")?.recoveredClaim === true,
  emergencyPageRecovers: ok("emergency")?.recoveredClaim === true,
  r1Refused: ok("r1Reader")?.recovered === false && ok("r1App")?.outcome === true && ok("r1App")?.recoveredClaim === false,
  r2Refused: ok("r2Reader")?.recovered === false && ok("r2App")?.outcome === true && ok("r2App")?.recoveredClaim === false,
  r2OtherTreeStillWorks: ok("r2AppOtherTree")?.recoveredClaim === true,
  r3NoClaimOffered: ok("r3App")?.outcome === true && ok("r3App")?.recoveredClaim === false,
};
mkdirSync("docs/results/lifeboat", { recursive: true });
const file = `docs/results/lifeboat/combined-failure-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
writeFileSync(file, JSON.stringify(results, null, 1));
console.log(JSON.stringify(results, null, 1));
console.log(`${Object.values(results.pass as Record<string, boolean>).every(Boolean) ? "PASS" : "FAIL"} → ${resolve(file)}`);
