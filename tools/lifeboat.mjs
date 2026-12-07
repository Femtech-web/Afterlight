#!/usr/bin/env node
// Lifeboat reader: rebuilds a DeWEB package or site from X Layer with nothing but JSON-RPC (eth_call, eth_getCode).
// It does not use TapeOut's SiteRegistry, names, gateways, GitHub or any Afterlight server.
// Standalone: Node 18+, no dependencies; this file is itself stored on X Layer as one immutable data contract.
//
//   Afterlight package:  node lifeboat.mjs --processor 0x… [--circuit 1] --manifest 0x<sha256> [--out DIR] [--serve]
//                        node lifeboat.mjs --seal 0x… --manifest 0x<sha256> …
//   Any DeWEB site:      node lifeboat.mjs --head 0x… --index-sha 0x<sha256> [--out DIR] [--serve]
//   Common options:      --rpc URL,URL  --port N
//
// Trust: the hash from the card (--manifest, or --index-sha for other sites) is the root. Everything else (which seal,
// where the index is, which node answers) only says where to look; a lie there can only make the rebuild fail.
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join, resolve } from "node:path";

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const RPCS = (arg("rpc") ?? "https://xlayerrpc.okx.com,https://rpc.xlayer.tech,https://xlayer.drpc.org").split(",");
const OUT = resolve(arg("out", "afterlight-recovered"));
const MANIFEST = (arg("manifest") ?? "").toLowerCase();
const INDEX_SHA = (arg("index-sha") ?? "").toLowerCase();
const fail = (m) => { console.error(`lifeboat: ${m}`); process.exit(1); };
const HEX32 = /^0x[0-9a-f]{64}$/;
if (arg("head") ? !HEX32.test(INDEX_SHA) : !HEX32.test(MANIFEST)) fail("needs the hash from your recovery card: --manifest 0x<64 hex> (Afterlight) or --head 0x… --index-sha 0x<64 hex> (any site)");

const hosts = new Map();
const answered = new Set();
const transient = (m) => Object.assign(new Error(m), { transient: true });
async function post(url, body) {
  hosts.set(new URL(url).host, (hosts.get(new URL(url).host) ?? 0) + 1);
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) }).catch((e) => { throw transient(String(e.message)); });
  answered.add(url);
  if (!r.ok) throw r.status === 429 || r.status >= 500 ? transient(`HTTP ${r.status}`) : new Error(`HTTP ${r.status}`);
  return r.json();
}
// Each batch is tried on every RPC in turn; a refused batch is split (some providers cap batch size). An error reply is
// a failing node, not a lying one (a liar answers with wrong data), so it counts as busy.
async function batch(reqs, urls = RPCS) {
  let busy = true;
  for (const url of urls) {
    try {
      const res = await post(url, reqs.map((p, id) => ({ jsonrpc: "2.0", id, ...p })));
      const byId = new Map(res.map((x) => [x.id, x]));
      return reqs.map((_, id) => { const x = byId.get(id); if (!x || typeof x.result !== "string") throw transient(x?.error?.message ?? "no result"); return x.result; });
    } catch (e) {
      busy &&= !!e.transient;
    }
  }
  if (reqs.length === 1) throw busy ? transient(`no RPC answered ${reqs[0].method} (busy or unreachable)`) : new Error(`no RPC answered ${reqs[0].method}`);
  const h = reqs.length >> 1;
  return [...(await batch(reqs.slice(0, h), urls)), ...(await batch(reqs.slice(h), urls))];
}
const call = async (to, data) => (await batch([{ method: "eth_call", params: [{ to, data }, "latest"] }]))[0];
const hex = (s) => Buffer.from(s.slice(2), "hex");
const sha = (b) => `0x${createHash("sha256").update(b).digest("hex")}`;

// Data contracts: runtime code is 0x00 (STOP) followed by the bytes; anything else is refused.
async function readData(addrs, urls = RPCS) {
  const out = [];
  for (let i = 0; i < addrs.length; i += 8) {
    for (const [j, c] of (await batch(addrs.slice(i, i + 8).map((a) => ({ method: "eth_getCode", params: [a, "latest"] })), urls)).entries()) {
      const b = hex(c);
      if (b.length < 2 || b[0] !== 0) throw new Error(`${addrs[i + j]} holds no data (${b.length ? "unexpected code" : "no code: the chunk is missing"})`);
      out.push(b.subarray(1));
    }
  }
  return out;
}
// Wrong bytes from one RPC must not stop a recovery another RPC can serve: on any failed check, ask each RPC on its
// own, then keep retrying RPCs that were only busy, with growing pauses (an RPC that never answered gets two tries).
// Fails only if none returns bytes that pass, reporting wrong or missing data before "busy".
async function checked(read, check) {
  let wrong, busy;
  let tries = [RPCS, ...RPCS.map((u) => [u])];
  for (let pass = 0; pass < 6 && tries.length; pass++) {
    if (pass) await new Promise((r) => setTimeout(r, Math.min(1500 * 2 ** (pass - 1), 20_000) * (0.5 + Math.random())));
    const again = [];
    for (const urls of tries) {
      try {
        const v = await read(urls);
        check(v);
        return v;
      } catch (e) {
        if (!e.transient) wrong ??= e;
        else if (urls.length === 1 && (pass < 1 || answered.has(urls[0]))) { busy ??= e; again.push(urls); }
        else busy ??= e;
      }
    }
    tries = again;
  }
  throw wrong ?? busy;
}

const throwErr = (m) => { throw new Error(m); };
const PATH = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/;
function parseIndex(b) {
  let o = 0;
  const take = (n) => { if (o + n > b.length) throwErr("index truncated"); const v = b.subarray(o, o + n); o += n; return v; };
  const u16 = () => take(2).readUInt16BE(0);
  if (take(4).toString("latin1") !== "ALB1") throwErr("not a Lifeboat index");
  const files = [];
  for (let n = u16(); n > 0; n--) {
    const path = take(u16()).toString("utf8");
    if (!PATH.test(path) || path.split("/").some((s) => s === "." || s === "..") || (files.length && !(files.at(-1).path < path))) throwErr(`bad or unsorted path ${JSON.stringify(path)}`);
    const size = take(4).readUInt32BE(0);
    const fileSha = `0x${take(32).toString("hex")}`;
    const chunks = Array.from({ length: u16() }, () => `0x${take(20).toString("hex")}`);
    if (!size || !chunks.length) throwErr(`${path}: empty entry`);
    files.push({ path, size, sha: fileSha, chunks });
  }
  if (o !== b.length) throwErr("trailing bytes after index");
  return files;
}

// Where to look, asked of every RPC on its own: a lying node can add a wrong candidate but cannot hide the right one.
async function locate(urls) {
  let seal = arg("seal")?.toLowerCase();
  const processor = arg("processor");
  const ask = async (to, data) => (await batch([{ method: "eth_call", params: [{ to, data }, "latest"] }], urls))[0];
  if (processor) {
    const holder = `0x${(await ask(processor, `0x6352211e${BigInt(arg("circuit", "1")).toString(16).padStart(64, "0")}`)).slice(26)}`;
    if (seal && seal !== holder) throw new Error(`the processor says circuit ${arg("circuit", "1")} is held by ${holder}, not ${seal}`);
    seal = holder;
  }
  if (!/^0x[0-9a-f]{40}$/.test(seal ?? "")) throw new Error("--seal 0x… or --processor 0x… (or --head for other sites) is required");
  return { seal, head: `0x${(await ask(seal, "0xc3cd0005")).slice(26)}`, indexSha: (await ask(seal, "0x8770abb5")).toLowerCase() };
}

async function rebuild({ head, indexSha }) {
  const [h] = await checked((urls) => readData([head], urls), ([x]) => { if (x.length < 5 || x.subarray(0, 4).toString("latin1") !== "ALH1" || x.length !== 5 + 20 * x[4]) throw new Error(`no valid Lifeboat head at ${head} (a node may have named the wrong one)`); });
  const parts = Array.from({ length: h[4] }, (_, i) => `0x${h.subarray(5 + 20 * i, 25 + 20 * i).toString("hex")}`);
  const index = await checked(async (urls) => Buffer.concat(await readData(parts, urls)), (x) => { if (sha(x) !== indexSha) throw new Error(`index SHA-256 ${sha(x)} does not match ${INDEX_SHA ? "your card" : "the seal's pin"} (${indexSha})`); });
  const files = parseIndex(index);
  const got = new Map();
  let next = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (next < files.length) {
      const f = files[next++];
      got.set(f.path, await checked(async (urls) => Buffer.concat(await readData(f.chunks, urls)), (x) => { if (x.length !== f.size || sha(x) !== f.sha) throw new Error(`${f.path}: bytes do not match the index`); }));
      process.stderr.write(`\r${got.size}/${files.length} files`);
    }
  }));
  process.stderr.write("\n");
  if (MANIFEST) {
    const manifestBytes = got.get("afterlight.json");
    if (!manifestBytes || sha(manifestBytes) !== MANIFEST) throw new Error(`the manifest does not match the recovery card (${manifestBytes ? sha(manifestBytes) : "missing"})`);
    const m = JSON.parse(manifestBytes.toString("utf8"));
    const listed = [...m.files, ...m.claimSets.flatMap((s) => [...s.segments, ...(s.redeemerIndex ?? [])])];
    if (listed.length + 1 !== files.length) throw new Error("the index and the manifest list different files");
    for (const f of listed) if (sha(got.get(f.path) ?? Buffer.alloc(0)) !== String(f.sha256).toLowerCase()) throw new Error(`${f.path} does not match the manifest`);
  }
  return { files, got };
}

const t0 = Date.now();
let lastErr;
const candidates = arg("head") ? [{ seal: null, head: arg("head").toLowerCase(), indexSha: INDEX_SHA }] : [];
if (!candidates.length) {
  for (const urls of [RPCS, ...RPCS.map((u) => [u])]) {
    try {
      const c = await locate(urls);
      if (!candidates.some((x) => x.head === c.head && x.indexSha === c.indexSha)) candidates.push(c);
    } catch (e) {
      lastErr ??= e;
    }
  }
}
let result;
for (const c of candidates) {
  try {
    result = { ...c, ...(await rebuild(c)) };
    break;
  } catch (e) {
    lastErr = e;
  }
}
if (!result) fail(lastErr?.message ?? "nothing to rebuild");
const { seal, head, indexSha, files, got } = result;
for (const [p, b] of got) { mkdirSync(dirname(join(OUT, p)), { recursive: true }); writeFileSync(join(OUT, p), b); }
const total = [...got.values()].reduce((n, b) => n + b.length, 0);
console.log(JSON.stringify({ seal: seal ?? null, head, indexSha256: indexSha, manifestSha256: MANIFEST || null, files: files.length, bytes: total, seconds: (Date.now() - t0) / 1000, out: OUT, hostsContacted: Object.fromEntries(hosts) }, null, 1));
console.log(MANIFEST ? `Every file matches the manifest on your recovery card. Next: node ${join(OUT, "afterlight.mjs")} verify --dir ${OUT}` : "Every file matches the index on your card.");

if (process.argv.includes("--serve")) {
  const types = { ".html": "text/html; charset=utf-8", ".json": "application/json", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2", ".md": "text/markdown; charset=utf-8" };
  const port = Number(arg("port", "8799"));
  createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, "http://x").pathname).replace(/^\/+/, "") || "index.html";
    if (!got.has(p)) { res.writeHead(404).end(); return; }
    res.writeHead(200, { "content-type": types[extname(p)] ?? "application/octet-stream" }).end(got.get(p));
  }).listen(port, "127.0.0.1", () => console.log(`Serving the recovered app at http://127.0.0.1:${port}/ (only files that matched your card)`));
}
