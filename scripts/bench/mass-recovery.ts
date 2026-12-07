// Mass-recovery harness. Local mock X Layer and Ethereum providers serve the real package (every chunk as a STOP-
// prefixed data contract, read with eth_getCode as the Lifeboat path does) with configurable latency, capacity, rate
// limits, failures, lies and outages. Simulated users run the real recovery code in worker threads: open the Lifeboat
// index, fetch the manifest and their own tree, rebuild it, take their proof, and check root, claim status and a
// claim simulation with Ethereum. Old ("legacy": round-robin RPC, no integrity retry, JavaScript Merkle) and new
// ("improved": adaptive RPC pool, integrity retry, WebAssembly Merkle) run under identical conditions; "mirror" is
// improved plus one mirror (a static copy of the package that is itself rate-limited and corrupts 5% of responses),
// tried first and verified by SHA-256, with X Layer as the fallback.
// Everything is local: no public provider is contacted and no transaction is sent.
//   node --import tsx scripts/bench/mass-recovery.ts [--users 1,100,1000] [--scenarios healthy,liar,down,congested,combined]
//     [--variants legacy,improved,mirror]
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { gunzipSync } from "node:zlib";
import {
  HEADER_BYTES, bytesToHex, concat, decodeBody, decodeHeader, findRecord, hexToBytes, sha256Hex, type PackageManifest,
} from "@afterlight/core";
import { blastTree, treeIndexOf } from "@afterlight/blast";
import { createRpcPool, encodeHead, encodeIndex, fromMirrors, openLifeboat, recoverFile, readDataContracts, splitParts, type LifeboatEntry } from "@afterlight/engine";

const DIR = "build/package";
const addrOf = (s: string) => `0x${createHash("sha256").update(s).digest("hex").slice(0, 40)}` as `0x${string}`;

type Behaviour = { latencyMs: number; jitterMs: number; capacity: number; ratePerSec: number; errorRate: number; lieRate: number; down: boolean };
const base: Behaviour = { latencyMs: 40, jitterMs: 40, capacity: 64, ratePerSec: 2_000, errorRate: 0, lieRate: 0, down: false };
const MIRROR: Behaviour = { ...base, latencyMs: 60, ratePerSec: 1_000, capacity: 64, lieRate: 0.05 };
const SCENARIOS: Record<string, { xlayer: Partial<Behaviour>[]; eth: Partial<Behaviour>[] }> = {
  healthy: { xlayer: [{}, {}, {}], eth: [{}, {}] },
  liar: { xlayer: [{ lieRate: 1 }, {}, {}], eth: [{}, {}] },
  down: { xlayer: [{ down: true }, {}, {}], eth: [{ down: true }, {}] },
  congested: { xlayer: [{ ratePerSec: 150, capacity: 16, latencyMs: 120 }, { ratePerSec: 150, capacity: 16, latencyMs: 120 }, { ratePerSec: 150, capacity: 16, latencyMs: 120 }], eth: [{ ratePerSec: 100 }, { ratePerSec: 100 }] },
  combined: { xlayer: [{ down: true }, { lieRate: 1 }, { ratePerSec: 200, capacity: 16, errorRate: 0.05 }], eth: [{ errorRate: 0.2 }, { ratePerSec: 150 }] },
};

if (isMainThread) {
  const args = process.argv.slice(2);
  const opt = (n: string, d: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1]! : d; };
  const sizes = opt("users", "1,100,1000").split(",").map(Number);
  const scenarios = opt("scenarios", "healthy,liar,down,congested,combined").split(",");
  const variants = opt("variants", "legacy,improved").split(",");

  // The package as data contracts: every file split into 24,000-byte chunks at deterministic addresses, plus the index.
  const m = JSON.parse(readFileSync(join(DIR, "afterlight.json"), "utf8")) as PackageManifest;
  const paths = [...m.files.map((f) => f.path), ...m.claimSets.flatMap((s) => [...s.segments, ...(s.redeemerIndex ?? [])].map((f) => f.path)), "afterlight.json"];
  const code = new Map<string, string>();
  const entries: LifeboatEntry[] = paths.map((p) => {
    const b = new Uint8Array(readFileSync(join(DIR, p)));
    const chunks: `0x${string}`[] = [];
    for (let o = 0, i = 0; o < b.length; o += 24_000, i++) { const a = addrOf(`${p}#${i}`); code.set(a, bytesToHex(concat(Uint8Array.of(0), b.subarray(o, o + 24_000)))); chunks.push(a); }
    return { path: p, size: b.length, sha256: sha256Hex(b), chunks };
  });
  const index = encodeIndex(entries);
  const parts = splitParts(index).map((p, i) => { const a = addrOf(`part#${i}`); code.set(a, bytesToHex(concat(Uint8Array.of(0), p))); return a; });
  const head = addrOf("head");
  code.set(head, bytesToHex(concat(Uint8Array.of(0), encodeHead(parts))));
  const accounts = m.claimSets[0]!.segments.flatMap((s) => {
    const f = new Uint8Array(readFileSync(join(DIR, s.path)));
    const h = decodeHeader(f);
    const recs = decodeBody(new Uint8Array(gunzipSync(f.subarray(HEADER_BYTES))), h.leafCount, h.rawLength);
    return [recs[7], recs[recs.length >> 1], recs[recs.length - 3]].map((r) => bytesToHex(r!.account));
  });

  // A provider: token-bucket rate limit (HTTP 429), capacity limit (HTTP 503), latency, errors, lies, outage.
  function provider(kind: "xlayer" | "eth", b: Behaviour, counters: Record<string, number>): Promise<{ url: string; server: Server }> {
    let tokens = b.ratePerSec, last = Date.now(), active = 0;
    const server = createServer(async (req, res) => {
      if (b.down) { req.socket.destroy(); return; }
      const t = Date.now(); tokens = Math.min(b.ratePerSec, tokens + ((t - last) / 1000) * b.ratePerSec); last = t;
      let body = ""; for await (const c of req) body += c;
      const reqs = [JSON.parse(body)].flat() as { id: number; method: string; params: any[] }[];
      counters.requests! += 1; counters.calls! += reqs.length;
      if (tokens < reqs.length) { counters.rejected429! += 1; res.writeHead(429).end(); return; }
      tokens -= reqs.length;
      if (active >= b.capacity) { counters.rejected503! += 1; res.writeHead(503).end(); return; }
      active++;
      await new Promise((r) => setTimeout(r, b.latencyMs + Math.random() * b.jitterMs));
      active--;
      if (Math.random() < b.errorRate) { counters.errors! += 1; res.writeHead(500).end(); return; }
      const out = reqs.map((q) => {
        let result: string;
        if (kind === "xlayer") {
          result = code.get(String(q.params[0]).toLowerCase()) ?? "0x";
          if (b.lieRate && Math.random() < b.lieRate && result.length > 100) { result = `${result.slice(0, 90)}${result[90] === "0" ? "1" : "0"}${result.slice(91)}`; counters.lies! += 1; }
        } else if (q.method === "eth_chainId") result = "0x1";
        else { const sel = String(q.params[0].data).slice(0, 10); result = sel === "0xae6dead7" ? `0x${"0".repeat(63)}1` : sel === "0xc884ef83" ? `0x${"0".repeat(64)}` : "0x"; }
        counters.bytesOut! += result.length;
        return { jsonrpc: "2.0", id: q.id, result };
      });
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(Array.isArray(JSON.parse(body)) ? out : out[0]));
    });
    return new Promise((r) => server.listen(0, "127.0.0.1", () => r({ url: `http://127.0.0.1:${(server.address() as any).port}`, server })));
  }

  // A mirror: the package folder over plain HTTP, rate-limited per request, sometimes corrupting a byte.
  function mirror(b: Behaviour, counters: Record<string, number>): Promise<{ url: string; server: Server }> {
    let tokens = b.ratePerSec, last = Date.now(), active = 0;
    const files = new Map(paths.map((p) => [`/${p}`, new Uint8Array(readFileSync(join(DIR, p)))]));
    const server = createServer(async (req, res) => {
      const t = Date.now(); tokens = Math.min(b.ratePerSec, tokens + ((t - last) / 1000) * b.ratePerSec); last = t;
      counters.mirrorRequests! += 1;
      if (tokens < 1) { counters.mirror429! += 1; res.writeHead(429).end(); return; }
      tokens -= 1;
      if (active >= b.capacity) { counters.mirror503! += 1; res.writeHead(503).end(); return; }
      active++;
      await new Promise((r) => setTimeout(r, b.latencyMs + Math.random() * b.jitterMs));
      active--;
      const f = files.get(req.url ?? "");
      if (!f) { res.writeHead(404).end(); return; }
      let out = f;
      if (Math.random() < b.lieRate) { out = f.slice(); out[out.length >> 1] = out[out.length >> 1]! ^ 1; counters.mirrorLies! += 1; }
      counters.mirrorBytesOut! += out.length;
      res.end(out);
    });
    return new Promise((r) => server.listen(0, "127.0.0.1", () => r({ url: `http://127.0.0.1:${(server.address() as any).port}`, server })));
  }

  const results: unknown[] = [];
  const workers = Math.max(1, Math.min(8, availableParallelism() - 2));
  for (const scenario of scenarios) for (const n of sizes) for (const variant of variants) {
    const counters = { requests: 0, calls: 0, rejected429: 0, rejected503: 0, errors: 0, lies: 0, bytesOut: 0, mirrorRequests: 0, mirror429: 0, mirror503: 0, mirrorLies: 0, mirrorBytesOut: 0 };
    const sc = SCENARIOS[scenario]!;
    const xs = await Promise.all(sc.xlayer.map((b) => provider("xlayer", { ...base, ...b }, counters)));
    const es = await Promise.all(sc.eth.map((b) => provider("eth", { ...base, ...b }, counters)));
    const mi = variant === "mirror" ? await mirror(MIRROR, counters) : null;
    const users = Array.from({ length: n }, (_, i) => accounts[i % accounts.length]!);
    const t0 = Date.now();
    const per: any[] = [];
    let nextUser = 0;
    await Promise.all(Array.from({ length: Math.min(workers, n) }, () => new Promise<void>((resolve, reject) => {
      const w = new Worker(new URL(import.meta.url), { execArgv: process.execArgv, workerData: { head, indexSha: sha256Hex(index), manifestSha: sha256Hex(readFileSync(join(DIR, "afterlight.json"))), xlayer: xs.map((x) => x.url), eth: es.map((x) => x.url), mirror: mi?.url, variant } });
      const give = () => { if (nextUser < users.length) w.postMessage(users[nextUser++]); else { w.postMessage(null); } };
      w.on("message", (r) => { if (r.done) { resolve(); w.terminate(); return; } per.push(r); give(); });
      w.on("error", reject);
      // Each worker runs up to 32 users at once (each user on its own simulated device: its own RPC pool, no shared cache).
      for (let k = 0; k < 32; k++) give();
    })));
    const wall = (Date.now() - t0) / 1000;
    for (const x of [...xs, ...es, ...(mi ? [mi] : [])]) x.server.close();
    const ok = per.filter((p) => p.ok);
    const lat = ok.map((p) => p.ms).sort((a, b) => a - b);
    const q = (f: number) => (lat.length ? Math.round(lat[Math.min(lat.length - 1, Math.floor(f * lat.length))]!) : null);
    const row = {
      scenario, users: n, variant, successRate: Math.round((ok.length / n) * 1000) / 10, wallSeconds: wall,
      latencyMs: { p50: q(0.5), p95: q(0.95), p99: q(0.99) },
      perRecovery: { computeMs: Math.round(ok.reduce((s, p) => s + p.cpuMs, 0) / Math.max(1, ok.length)), bytesIn: Math.round(ok.reduce((s, p) => s + p.bytes, 0) / Math.max(1, ok.length)), rpcRequests: Math.round(ok.reduce((s, p) => s + p.requests, 0) / Math.max(1, ok.length)) },
      peakWorkerRssMB: Math.max(0, ...per.map((p) => p.rssMB)), providers: counters,
      failures: [...new Set(per.filter((p) => !p.ok).map((p) => p.error))].slice(0, 3),
    };
    results.push(row);
    console.log(`${scenario.padEnd(10)} ${String(n).padStart(5)} ${variant.padEnd(8)} success ${String(row.successRate).padStart(5)}% p50 ${row.latencyMs.p50} p95 ${row.latencyMs.p95} p99 ${row.latencyMs.p99} ms | ${row.perRecovery.computeMs} ms compute, ${Math.round(row.perRecovery.bytesIn / 1024)} KB, ${row.perRecovery.rpcRequests} req | 429 ${counters.rejected429} 503 ${counters.rejected503} lies ${counters.lies} | ${wall}s`);
  }
  mkdirSync("docs/results", { recursive: true });
  writeFileSync(`docs/results/mass-recovery-${new Date().toISOString().replace(/[:.]/g, "-")}.json`, JSON.stringify({ at: new Date().toISOString(), note: "Local mock providers serving the real package; simulated users run the real recovery code. Observed on this machine; not a measurement of public providers.", base, scenarios: SCENARIOS, results }, null, 1));
} else {
  const cfg = workerData as { head: `0x${string}`; indexSha: `0x${string}`; manifestSha: string; xlayer: string[]; eth: string[]; mirror?: string; variant: "legacy" | "improved" | "mirror" };
  const legacy = cfg.variant === "legacy";
  // The old recoverFile: no integrity retry.
  const recover = (pool: ReturnType<typeof createRpcPool>, e: LifeboatEntry) => legacy
    ? readDataContracts(pool, e.chunks).then((parts) => { const b = concat(...parts); if (b.length !== e.size || sha256Hex(b) !== e.sha256) throw new Error(`lifeboat: ${e.path}: SHA-256 does not match`); return b; })
    : recoverFile(pool, e);
  let active = 0, ended = false;
  parentPort!.on("message", async (account: string | null) => {
    if (account === null) { ended = true; if (active === 0) parentPort!.postMessage({ done: true }); return; }
    active++;
    const t0 = performance.now();
    let bytes = 0, requests = 0;
    const counting = (async (url: string, init: any) => { requests++; const r = await fetch(url, init); const b = new Uint8Array(await r.arrayBuffer()); bytes += b.length; return new Response(b, { status: r.status }); }) as typeof fetch;
    const strategy = legacy ? "legacy" : "adaptive";
    const x = createRpcPool(cfg.xlayer, { fetchImpl: counting, strategy, timeoutMs: 15_000, maxBatch: 8 });
    const eth = createRpcPool(cfg.eth, { fetchImpl: counting, strategy, timeoutMs: 15_000 });
    try {
      // With a mirror, X Layer is read only if the mirror cannot give bytes that match the pinned hashes.
      let byPath: Map<string, LifeboatEntry> | null = null;
      const lifeboat = async () => (byPath ??= new Map((await openLifeboat(x, cfg.head, cfg.indexSha)).map((e) => [e.path, e])));
      const get = async (path: string, sha: string) => (cfg.mirror ? await fromMirrors([cfg.mirror], path, sha, counting) : null) ?? recover(x, (await lifeboat()).get(path)!);
      if (!cfg.mirror) await lifeboat();
      const m = JSON.parse(new TextDecoder().decode(await get("afterlight.json", cfg.manifestSha))) as PackageManifest;
      const set = m.claimSets[0]!;
      const seg = set.segments.find((s) => s.tree === treeIndexOf(hexToBytes(account), set.partition.bits))!;
      const f = await get(seg.path, seg.sha256);
      const c1 = performance.now();
      const h = decodeHeader(f);
      const recs = decodeBody(new Uint8Array(gunzipSync(f.subarray(HEADER_BYTES))), h.leafCount, h.rawLength);
      const rec = findRecord(recs, hexToBytes(account))!;
      const { root } = await blastTree(recs, recs.indexOf(rec), { engine: legacy ? "js" : undefined });
      if (root !== seg.root.toLowerCase()) throw new Error("root mismatch");
      const computeMs = performance.now() - c1;
      const word = account.slice(2).toLowerCase().padStart(64, "0");
      await eth.batch([{ to: set.contract, data: `0xae6dead7${root.slice(2)}` }, { to: set.contract, data: `0xc884ef83${word}` }]);
      await eth.call("eth_call", [{ to: set.contract, data: "0x", from: account }, "latest"]);
      parentPort!.postMessage({ ok: true, ms: performance.now() - t0, cpuMs: computeMs, bytes, requests, rssMB: Math.round(process.memoryUsage().rss / 1048576) });
    } catch (e) {
      parentPort!.postMessage({ ok: false, error: String((e as Error).message).slice(0, 120), ms: performance.now() - t0, cpuMs: 0, bytes, requests, rssMB: Math.round(process.memoryUsage().rss / 1048576) });
    } finally {
      active--;
      if (ended && active === 0) parentPort!.postMessage({ done: true });
    }
  });
}
