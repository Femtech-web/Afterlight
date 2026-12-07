// One Blast tree: root and, optionally, one account's proof. Uses the WebAssembly core when available and the
// JavaScript tree otherwise; either way the proof is re-checked here in JavaScript before it is returned.
import {
  type Bytes, type LeafRecord, addressWord, buildStandardTree, bytesToHex, hexToBytes, nodeIndexOf, proofFor, rootFromProof,
  standardTree4Words, uint256,
} from "@afterlight/core";
import { blastLeafOf, redeemersHash } from "./leaf.ts";

const EMPTY = redeemersHash([]);

export function encodeBlastLeaves(records: LeafRecord[]): Uint8Array {
  const enc = new Uint8Array(records.length * 128);
  records.forEach((r, i) => {
    enc.set(addressWord(r.account), i * 128);
    enc.set(uint256(r.a), i * 128 + 32);
    enc.set(uint256(r.b), i * 128 + 64);
    enc.set(r.list.length ? redeemersHash(r.list) : EMPTY, i * 128 + 96);
  });
  return enc;
}

export async function blastTree(records: LeafRecord[], target?: number, opts: { engine?: "wasm" | "js" } = {}): Promise<{ root: `0x${string}`; proof: `0x${string}`[]; engine: "wasm" | "js" }> {
  const w = opts.engine === "js" ? null : await standardTree4Words(encodeBlastLeaves(records), records.length, target ?? -1);
  let res: { root: `0x${string}`; proof: `0x${string}`[]; engine: "wasm" | "js" };
  if (w) res = { ...w, engine: "wasm" };
  else {
    const tree = buildStandardTree(records.map(blastLeafOf));
    const proof = target === undefined ? [] : proofFor(tree, nodeIndexOf(tree, blastLeafOf(records[target]!))).map(bytesToHex);
    res = { root: bytesToHex(tree.root), proof, engine: "js" };
  }
  if (target !== undefined && bytesToHex(rootFromProof(blastLeafOf(records[target]!), res.proof.map(hexToBytes) as Bytes[])) !== res.root) {
    throw new Error("proof does not reach the root");
  }
  return res;
}
