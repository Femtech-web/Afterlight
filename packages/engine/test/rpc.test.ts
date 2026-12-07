import { test } from "node:test";
import assert from "node:assert/strict";
import { bytesToHex, concat, sha256Hex } from "@afterlight/core";
import { createRpcPool, fromMirrors, recoverFile, withIntegrity, type LifeboatEntry } from "@afterlight/engine";

function rnd(n: number, seed: number): Uint8Array {
  const out = new Uint8Array(n);
  let x = seed >>> 0 || 1;
  for (let i = 0; i < n; i++) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; out[i] = x & 0xff; }
  return out;
}

// Several providers in front of the same chunks; each provider has a behaviour.
type Behaviour = "honest" | "lie" | "missing" | "429";
function providers(spec: Record<string, Behaviour>) {
  const data = rnd(60_000, 3);
  const chunks = [0, 1, 2].map((i) => ({ addr: bytesToHex(rnd(20, 100 + i)), code: concat(Uint8Array.of(0), data.subarray(i * 24_000, (i + 1) * 24_000)) }));
  const entry: LifeboatEntry = { path: "f.bin", size: data.length, sha256: sha256Hex(data), chunks: chunks.map((c) => c.addr) };
  const hits: Record<string, number> = {};
  const fetchImpl = (async (url: string, init: { body: string }) => {
    hits[url] = (hits[url] ?? 0) + 1;
    const b = spec[url];
    if (b === "429") return { ok: false, status: 429, json: async () => ({}) } as Response;
    const reqs = [JSON.parse(init.body)].flat() as { id: number; params: [string] }[];
    const res = reqs.map((r) => {
      const c = chunks.find((x) => x.addr === r.params[0])!.code.slice();
      if (b === "lie") c[100] = c[100]! ^ 1;
      return { jsonrpc: "2.0", id: r.id, result: b === "missing" ? "0x" : bytesToHex(c) };
    });
    return { ok: true, status: 200, json: async () => res } as Response;
  }) as unknown as typeof fetch;
  return { entry, hits, fetchImpl, data };
}

for (const order of [["mock://liar", "mock://honest"], ["mock://honest", "mock://liar"]]) {
  test(`a lying provider cannot stop recovery when an honest one exists (${order[0]} first)`, async () => {
    const p = providers({ "mock://liar": "lie", "mock://honest": "honest" });
    const rpc = createRpcPool(order, { fetchImpl: p.fetchImpl, sleep: async () => {} });
    assert.deepEqual(await recoverFile(rpc, p.entry), p.data);
  });
}

test("a provider claiming the chunk is missing cannot stop recovery either", async () => {
  const p = providers({ "mock://a": "missing", "mock://b": "honest" });
  const rpc = createRpcPool(["mock://a", "mock://b"], { fetchImpl: p.fetchImpl, sleep: async () => {} });
  assert.deepEqual(await recoverFile(rpc, p.entry), p.data);
});

test("when every provider lies, recovery is refused", async () => {
  const p = providers({ "mock://a": "lie", "mock://b": "missing" });
  const rpc = createRpcPool(["mock://a", "mock://b"], { fetchImpl: p.fetchImpl, sleep: async () => {} });
  await assert.rejects(recoverFile(rpc, p.entry), /lifeboat:/);
});

test("a liar is benched: later requests go to the honest provider first", async () => {
  const p = providers({ "mock://liar": "lie", "mock://honest": "honest" });
  const rpc = createRpcPool(["mock://liar", "mock://honest"], { fetchImpl: p.fetchImpl, sleep: async () => {} });
  await recoverFile(rpc, p.entry);
  const before = p.hits["mock://liar"] ?? 0;
  await recoverFile(rpc, p.entry);
  assert.equal(p.hits["mock://liar"] ?? 0, before);
});

test("a throttling provider (HTTP 429) is benched by the circuit breaker", async () => {
  const p = providers({ "mock://busy": "429", "mock://ok": "honest" });
  const rpc = createRpcPool(["mock://busy", "mock://ok"], { fetchImpl: p.fetchImpl, sleep: async () => {} });
  for (let i = 0; i < 5; i++) await recoverFile(rpc, p.entry);
  assert.equal(p.hits["mock://busy"], 1);
});

test("legacy round-robin keeps hitting the throttling provider (the behaviour the adaptive pool replaces)", async () => {
  const p = providers({ "mock://busy": "429", "mock://ok": "honest" });
  const rpc = createRpcPool(["mock://busy", "mock://ok"], { fetchImpl: p.fetchImpl, strategy: "legacy" });
  for (let i = 0; i < 5; i++) await recoverFile(rpc, p.entry).catch(() => {});
  assert.ok((p.hits["mock://busy"] ?? 0) > 1);
});

// An honest provider that is overloaded for a while, next to a liar: the integrity retry keeps waiting for it.
function overloaded(busyFor: number) {
  let busy = 0;
  const rpc = createRpcPool(["mock://liar", "mock://busy"], { fetchImpl: (async () => ({ ok: true, json: async () => ({}) })) as unknown as typeof fetch });
  const attempt = async (only?: string) => {
    if (only === "mock://busy") { if (busy++ < busyFor) throw new Error("all RPC endpoints failed: HTTP 429"); return "verified bytes"; }
    throw new Error("lifeboat: SHA-256 does not match");
  };
  return { rpc, attempt, isIntegrity: (e: unknown) => /lifeboat:/.test(String(e)) };
}

test("an honest provider that stays busy for several passes still delivers (overload costs time, not the recovery)", async () => {
  const o = overloaded(4);
  await o.rpc.call("eth_chainId", [], { only: "mock://busy" }); // it answered earlier in the session: alive, just busy
  assert.equal(await withIntegrity(o.rpc, o.attempt, o.isIntegrity, 1), "verified bytes");
});

test("the retry budget still ends: a provider that never recovers leads to a refusal", async () => {
  const o = overloaded(Infinity);
  await assert.rejects(withIntegrity(o.rpc, o.attempt, o.isIntegrity, 1, 50), /lifeboat:/);
});

test("a provider that never answers is dropped after two passes instead of holding the refusal for the whole budget", async () => {
  const rpc = createRpcPool(["mock://dead", "mock://liar"], { fetchImpl: (async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch });
  let deadTries = 0;
  const attempt = async (only?: string) => {
    if (only === "mock://dead") { deadTries++; throw new Error("all RPC endpoints failed: TypeError: fetch failed"); }
    throw new Error("lifeboat: SHA-256 does not match");
  };
  const t0 = Date.now();
  await assert.rejects(withIntegrity(rpc, attempt, (e) => /lifeboat:/.test(String(e)), 1, 60_000), /lifeboat:/);
  assert.equal(deadTries, 2);
  assert.ok(Date.now() - t0 < 5_000);
});

test("mirrors: wrong or missing bytes are skipped, matching bytes are used", async () => {
  const good = new TextEncoder().encode("package file");
  const fetchImpl = (async (url: string) => {
    if (url.startsWith("mock://liar/")) return { ok: true, arrayBuffer: async () => new TextEncoder().encode("forged file").buffer } as Response;
    if (url.startsWith("mock://gone/")) return { ok: false, status: 404 } as Response;
    return { ok: true, arrayBuffer: async () => good.buffer } as Response;
  }) as unknown as typeof fetch;
  assert.deepEqual(await fromMirrors(["mock://liar", "mock://gone", "mock://good/"], "f.bin", sha256Hex(good), fetchImpl), good);
  assert.equal(await fromMirrors(["mock://liar", "mock://gone"], "f.bin", sha256Hex(good), fetchImpl), null);
});

test("a provider that has only ever replied 429 is busy, not unreachable: it keeps the full patience", async () => {
  const rpc = createRpcPool(["mock://liar", "mock://busy"], { fetchImpl: (async () => ({ ok: false, status: 429, json: async () => ({}) })) as unknown as typeof fetch, sleep: async () => {} });
  await rpc.call("eth_chainId", [], { only: "mock://busy" }).catch(() => {});
  let busy = 0;
  const attempt = async (only?: string) => {
    if (only === "mock://busy") { if (busy++ < 4) throw new Error("all RPC endpoints failed: Error: HTTP 429"); return "verified bytes"; }
    throw new Error("lifeboat: SHA-256 does not match");
  };
  assert.equal(await withIntegrity(rpc, attempt, (e) => /lifeboat:/.test(String(e)), 1), "verified bytes");
});
