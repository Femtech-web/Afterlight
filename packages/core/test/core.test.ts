import { test } from "node:test";
import assert from "node:assert/strict";
import { gzipSync, gunzipSync } from "node:zlib";
import { StandardMerkleTree } from "@openzeppelin/merkle-tree";
import {
  buildStandardTree, bytesToHex, canonicalJson, decodeBody, decodeHeader, encodeBody, encodeHeader, findRecord,
  hexToBytes, nodeIndexOf, proofFor, rootFromProof, type LeafRecord,
} from "@afterlight/core";
import { blastLeafOf, redeemersHash } from "@afterlight/blast";

function rnd(n: number, seed: number): Uint8Array {
  const out = new Uint8Array(n);
  let x = seed >>> 0 || 1;
  for (let i = 0; i < n; i++) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; out[i] = x & 0xff; }
  return out;
}

const records: LeafRecord[] = Array.from({ length: 1000 }, (_, i) => ({
  account: rnd(20, i + 1),
  a: BigInt(i) * 10n ** 15n + 7n,
  b: i % 3 ? 0n : 10n ** 24n + BigInt(i),
  list: i % 10 ? [] : [rnd(20, 5000 + i), rnd(20, 9000 + i)],
}));

test("tree matches OpenZeppelin StandardMerkleTree on the Blast leaf schema", () => {
  const ours = buildStandardTree(records.map(blastLeafOf));
  const oz = StandardMerkleTree.of(
    records.map((r) => [bytesToHex(r.account), r.a.toString(), r.b.toString(), bytesToHex(redeemersHash(r.list))]),
    ["address", "uint256", "uint256", "bytes32"],
  );
  assert.equal(bytesToHex(ours.root), oz.root);
  for (const i of [0, 1, 499, 999]) {
    const leaf = blastLeafOf(records[i]!);
    const proof = proofFor(ours, nodeIndexOf(ours, leaf));
    assert.deepEqual(proof.map(bytesToHex), oz.getProof(i));
    assert.equal(bytesToHex(rootFromProof(leaf, proof)), oz.root);
  }
});

test("a changed amount, list or proof element no longer reaches the root", () => {
  const tree = buildStandardTree(records.map(blastLeafOf));
  const r = records[10]!;
  const proof = proofFor(tree, nodeIndexOf(tree, blastLeafOf(r)));
  const root = bytesToHex(tree.root);
  assert.notEqual(bytesToHex(rootFromProof(blastLeafOf({ ...r, a: r.a + 1n }), proof)), root);
  assert.notEqual(bytesToHex(rootFromProof(blastLeafOf({ ...r, list: r.list.slice(1) }), proof)), root);
  const bad = proof.map((p, i) => (i === 3 ? Uint8Array.from(p, (x, j) => (j === 0 ? x ^ 1 : x)) : p));
  assert.notEqual(bytesToHex(rootFromProof(blastLeafOf(r), bad)), root);
});

test("segment body round-trips and lookups find every account", () => {
  const body = encodeBody(records);
  const back = decodeBody(gunzipSync(gzipSync(body)), records.length);
  for (const r of records) {
    const f = findRecord(back, r.account)!;
    assert.ok(f);
    assert.equal(f.a, r.a);
    assert.equal(f.b, r.b);
    assert.deepEqual(f.list.map(bytesToHex), r.list.map(bytesToHex));
  }
  assert.equal(findRecord(back, rnd(20, 123456)), undefined);
});

test("segment decoding rejects truncated, padded and reordered bodies", () => {
  const body = encodeBody(records);
  assert.throws(() => decodeBody(body.subarray(0, body.length - 1), records.length));
  assert.throws(() => decodeBody(new Uint8Array([...body, 0]), records.length));
  const swapped = body.slice();
  swapped.set(body.subarray(20, 40), 0);
  assert.throws(() => decodeBody(swapped, records.length));
  assert.throws(() => encodeBody([records[0]!, { ...records[0]! }]));
});

test("segment header round-trips and refuses unknown encodings", () => {
  const root = bytesToHex(rnd(32, 77));
  const h = encodeHeader({ codec: 1, layout: 1, schema: 1, leafCount: 34007, rawLength: 999, root });
  assert.deepEqual(decodeHeader(h), { codec: 1, layout: 1, schema: 1, leafCount: 34007, rawLength: 999, root });
  const other = h.slice();
  other[4] = 3;
  assert.throws(() => decodeHeader(other));
  assert.throws(() => decodeHeader(h.subarray(0, 40)));
});

test("canonical JSON is key-order independent", () => {
  assert.equal(canonicalJson({ b: 1, a: [{ d: 2, c: "x" }] }), canonicalJson({ a: [{ c: "x", d: 2 }], b: 1 }));
  assert.equal(canonicalJson({ b: 1, a: 2 }), '{"a":2,"b":1}');
});

test("hex helpers reject malformed input", () => {
  assert.throws(() => hexToBytes("0xabc"));
  assert.throws(() => hexToBytes("0xzz"));
  assert.equal(bytesToHex(hexToBytes("0x00ff")), "0x00ff");
});

test("strict decoding: non-minimal uvarints, non-longest prefixes and wrong lengths are rejected", async () => {
  const { Reader } = await import("@afterlight/core");
  assert.throws(() => new Reader(Uint8Array.of(0x81, 0x00)).uvarint());
  assert.equal(new Reader(Uint8Array.of(0x00)).uvarint(), 0n);
  assert.throws(() => new Reader(new Uint8Array(38).fill(0x80)).uvarint());
  const sorted = [...records].sort((x, y) => Buffer.compare(x.account, y.account)).slice(0, 2);
  const body = encodeBody(sorted);
  const k = body[20]!;
  const shorter = new Uint8Array([...body.subarray(0, 20), k - 1, sorted[1]!.account[k - 1]!, ...body.subarray(21)]);
  if (k > 0) assert.throws(() => decodeBody(shorter, 2));
  assert.throws(() => decodeBody(body, 2, body.length + 1));
  assert.throws(() => decodeBody(body, 0));
});
