import { test } from "node:test";
import assert from "node:assert/strict";
import { bytesToHex, concat, hexToBytes, sha256Hex } from "@afterlight/core";
import {
  createRpcPool, dataContractInitCode, decodeHead, decodeIndex, encodeHead, encodeIndex, openLifeboat, recoverFile,
  splitParts, type LifeboatEntry,
} from "@afterlight/engine";

function rnd(n: number, seed: number): Uint8Array {
  const out = new Uint8Array(n);
  let x = seed >>> 0 || 1;
  for (let i = 0; i < n; i++) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; out[i] = x & 0xff; }
  return out;
}
const addr = (i: number) => bytesToHex(rnd(20, 70_000 + i));

// A fake chain: address → runtime code. The RPC answers eth_getCode from it, optionally through a tampering hook.
function chain(files: Record<string, Uint8Array>, chunk = 24_000) {
  const code = new Map<string, Uint8Array>();
  const entries: LifeboatEntry[] = [];
  let k = 0;
  for (const [path, bytes] of Object.entries(files)) {
    const chunks: `0x${string}`[] = [];
    for (let o = 0; o < bytes.length; o += chunk) {
      const a = addr(k++);
      code.set(a, concat(Uint8Array.of(0), bytes.subarray(o, o + chunk)));
      chunks.push(a);
    }
    entries.push({ path, size: bytes.length, sha256: sha256Hex(bytes), chunks });
  }
  const index = encodeIndex(entries);
  const parts = splitParts(index, 1000).map((p) => { const a = addr(k++); code.set(a, concat(Uint8Array.of(0), p)); return a; });
  const head = addr(k++);
  code.set(head, concat(Uint8Array.of(0), encodeHead(parts)));
  let tamper: (a: string, c: Uint8Array) => Uint8Array = (_a, c) => c;
  const fetchImpl = (async (_url: string, init: { body: string }) => {
    const reqs = JSON.parse(init.body) as { id: number; params: [string, string] }[];
    const res = reqs.map((r) => ({ jsonrpc: "2.0", id: r.id, result: bytesToHex(tamper(r.params[0], code.get(r.params[0]) ?? new Uint8Array())) }));
    return { ok: true, json: async () => res } as Response;
  }) as unknown as typeof fetch;
  const rpc = createRpcPool(["mock://"], { fetchImpl });
  return { rpc, head, sha: sha256Hex(index), entries, code, setTamper: (f: typeof tamper) => (tamper = f) };
}

const files = { "index.html": rnd(50_123, 1), "data/a.afs": rnd(24_000, 2), "afterlight.json": rnd(999, 3) };

test("recovers every file byte for byte from data contracts alone", async () => {
  const c = chain(files);
  const entries = await openLifeboat(c.rpc, c.head, c.sha);
  assert.deepEqual(entries.map((e) => e.path), ["afterlight.json", "data/a.afs", "index.html"]);
  for (const e of entries) assert.deepEqual(await recoverFile(c.rpc, e), files[e.path as keyof typeof files]);
});

test("refuses an index that is not the pinned one", async () => {
  const c = chain(files);
  await assert.rejects(openLifeboat(c.rpc, c.head, sha256Hex(Uint8Array.of(1))), /does not match the pinned/);
});

test("wrong entry: a chunk of another file is caught by size or hash", async () => {
  const c = chain(files);
  const [, b, idx] = await openLifeboat(c.rpc, c.head, c.sha);
  await assert.rejects(recoverFile(c.rpc, { ...idx!, chunks: [idx!.chunks[0]!, b!.chunks[0]!, idx!.chunks[2]!] }), /SHA-256 does not match/);
  await assert.rejects(recoverFile(c.rpc, { ...idx!, chunks: idx!.chunks.slice(0, 2) }), /bytes, expected/);
});

test("missing chunk, unexpected code and corrupted responses are refused", async () => {
  const c = chain(files);
  const entries = await openLifeboat(c.rpc, c.head, c.sha);
  const idx = entries.find((e) => e.path === "index.html")!;
  await assert.rejects(recoverFile(c.rpc, { ...idx, chunks: [idx.chunks[0]!, addr(9999), idx.chunks[2]!] }), /missing chunk/);
  c.setTamper((a, code) => (a === idx.chunks[1] ? concat(Uint8Array.of(0x60), code.subarray(1)) : code));
  await assert.rejects(recoverFile(c.rpc, idx), /not a STOP-prefixed data contract/);
  c.setTamper((a, code) => { if (a !== idx.chunks[1]) return code; const x = code.slice(); x[500] = x[500]! ^ 1; return x; });
  await assert.rejects(recoverFile(c.rpc, idx), /SHA-256 does not match/);
  c.setTamper((a, code) => (a === c.head ? code.subarray(0, code.length - 1) : code));
  await assert.rejects(openLifeboat(c.rpc, c.head, c.sha), /malformed head/);
  c.setTamper((a, code) => { const parts = decodeHead(c.code.get(c.head)!.subarray(1)); if (a !== parts[0]) return code; const x = code.slice(); x[10] = x[10]! ^ 1; return x; });
  await assert.rejects(openLifeboat(c.rpc, c.head, c.sha), /does not match the pinned/);
});

test("index decoding is strict", () => {
  const e = (path: string, extra: Partial<LifeboatEntry> = {}): LifeboatEntry => ({ path, size: 10, sha256: sha256Hex(Uint8Array.of(1)), chunks: [addr(path.length)], ...extra });
  const good = encodeIndex([e("a"), e("bb")]);
  assert.equal(decodeIndex(good).length, 2);
  assert.throws(() => decodeIndex(concat(good, Uint8Array.of(0))), /trailing/);
  assert.throws(() => decodeIndex(good.subarray(0, good.length - 1)), /truncated/);
  const swapped = good.slice();
  swapped.set(hexToBytes("0x4142"), 0);
  assert.throws(() => decodeIndex(swapped), /not an index/);
  for (const bad of ["../x", "/abs", "a//b", "a/./b", "a b", ""]) assert.throws(() => encodeIndex([e(bad)]), /invalid path/);
  assert.throws(() => encodeIndex([e("a", { chunks: [addr(1)] }), e("b", { chunks: [addr(1)] })]), /listed twice/);
  assert.throws(() => encodeIndex([e("a", { size: 0 })]), /bad size/);
  assert.throws(() => encodeIndex([e("a"), e("a")]), /strictly sorted/);
});

test("data contract creation code returns STOP followed by the data", () => {
  const data = rnd(24_000, 9);
  const init = hexToBytes(dataContractInitCode(data));
  assert.deepEqual(Array.from(init.subarray(0, 12)), [0x61, 0x5d, 0xc1, 0x80, 0x60, 0x0c, 0x60, 0x00, 0x39, 0x60, 0x00, 0xf3]);
  assert.equal(init[12], 0);
  assert.deepEqual(init.subarray(13), data);
  assert.throws(() => dataContractInitCode(rnd(24_576, 1)), /too large/);
});
