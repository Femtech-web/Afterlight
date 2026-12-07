import { test } from "node:test";
import assert from "node:assert/strict";
import { StandardMerkleTree } from "@openzeppelin/merkle-tree";
import { bytesToHex, compare, type LeafRecord } from "@afterlight/core";
import { blastTree, redeemersHash } from "@afterlight/blast";

function rnd(n: number, seed: number): Uint8Array {
  const out = new Uint8Array(n);
  let x = seed >>> 0 || 1;
  for (let i = 0; i < n; i++) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; out[i] = x & 0xff; }
  return out;
}
const records: LeafRecord[] = Array.from({ length: 3001 }, (_, i) => ({
  account: rnd(20, i + 1), a: BigInt(i) * 10n ** 15n + 7n, b: i % 3 ? 0n : 10n ** 24n + BigInt(i),
  list: i % 10 ? [] : [rnd(20, 5000 + i), rnd(20, 9000 + i)],
})).sort((x, y) => compare(x.account, y.account));

test("the WebAssembly and JavaScript engines give the same root and proofs, equal to OpenZeppelin's", async () => {
  const oz = StandardMerkleTree.of(records.map((r) => [bytesToHex(r.account), r.a.toString(), r.b.toString(), bytesToHex(redeemersHash(r.list))]), ["address", "uint256", "uint256", "bytes32"]);
  for (const target of [0, 1, 1500, 3000]) {
    const w = await blastTree(records, target);
    const j = await blastTree(records, target, { engine: "js" });
    assert.equal(w.engine, "wasm");
    assert.equal(w.root, j.root);
    assert.equal(w.root, oz.root);
    assert.deepEqual(w.proof, j.proof);
    assert.deepEqual(w.proof, oz.getProof(target === 0 ? 0 : [...oz.entries()].findIndex(([, v]) => v[0] === bytesToHex(records[target]!.account))));
  }
});

test("a tree with a duplicate leaf is refused", async () => {
  await assert.rejects(blastTree([records[0]!, records[0]!]), /duplicate/);
});
