// Like-for-like: the current JavaScript tree build versus the Rust/WebAssembly core (crates/merkle-wasm), on the
// real package. Every root must equal the manifest's and every proof must equal the JavaScript one.
//   cargo build --release --target wasm32-unknown-unknown --manifest-path crates/merkle-wasm/Cargo.toml
//   node --import tsx scripts/bench/wasm-vs-js.ts [--dir build/package]
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import {
  HEADER_BYTES, addressWord, buildStandardTree, bytesToHex, decodeBody, decodeHeader, nodeIndexOf, proofFor,
  uint256, type LeafRecord, type PackageManifest,
} from "@afterlight/core";
import { blastLeafOf, redeemersHash } from "@afterlight/blast";

const dir = process.argv.includes("--dir") ? process.argv[process.argv.indexOf("--dir") + 1]! : "build/package";
const m = JSON.parse(readFileSync(join(dir, "afterlight.json"), "utf8")) as PackageManifest;
const wasmBytes = readFileSync("crates/merkle-wasm/target/wasm32-unknown-unknown/release/afterlight_merkle_wasm.wasm");
const { instance } = await WebAssembly.instantiate(wasmBytes);
const w = instance.exports as unknown as { memory: WebAssembly.Memory; alloc(n: number): number; dealloc(p: number, n: number): void; blast_tree(enc: number, n: number, target: number, out: number): number };

const EMPTY = redeemersHash([]);
function encode(records: LeafRecord[]): Uint8Array {
  const enc = new Uint8Array(records.length * 128);
  records.forEach((r, i) => {
    enc.set(addressWord(r.account), i * 128);
    enc.set(uint256(r.a), i * 128 + 32);
    enc.set(uint256(r.b), i * 128 + 64);
    enc.set(r.list.length ? redeemersHash(r.list) : EMPTY, i * 128 + 96);
  });
  return enc;
}
function wasmTree(records: LeafRecord[], target: number) {
  const enc = encode(records);
  const p = w.alloc(enc.length), out = w.alloc(32 + 32 * 64);
  new Uint8Array(w.memory.buffer, p, enc.length).set(enc);
  const d = w.blast_tree(p, records.length, target, out) >>> 0;
  const o = new Uint8Array(w.memory.buffer, out, 32 + 32 * d).slice();
  w.dealloc(p, enc.length); w.dealloc(out, 32 + 32 * 64);
  if (d === 0xffffffff) throw new Error("duplicate leaf");
  return { root: bytesToHex(o.subarray(0, 32)), proof: Array.from({ length: d }, (_, k) => bytesToHex(o.subarray(32 + 32 * k, 64 + 32 * k))) };
}

const rows: { tree: string; leaves: number; jsMs: number; wasmMs: number }[] = [];
let allRootsOk = true, proofsOk = true, totalJs = 0, totalWasm = 0;
for (const set of m.claimSets) for (const seg of set.segments) {
  const f = new Uint8Array(readFileSync(join(dir, seg.path)));
  const h = decodeHeader(f);
  const recs = decodeBody(new Uint8Array(gunzipSync(f.subarray(HEADER_BYTES))), h.leafCount, h.rawLength);
  const target = recs.length >> 1;
  let a = performance.now();
  const tree = buildStandardTree(recs.map(blastLeafOf));
  const jsProof = proofFor(tree, nodeIndexOf(tree, blastLeafOf(recs[target]!))).map(bytesToHex);
  const jsMs = performance.now() - a;
  a = performance.now();
  const wr = wasmTree(recs, target);
  const wasmMs = performance.now() - a;
  allRootsOk &&= wr.root === seg.root.toLowerCase() && bytesToHex(tree.root) === wr.root;
  proofsOk &&= wr.proof.join() === jsProof.join();
  totalJs += jsMs; totalWasm += wasmMs;
  rows.push({ tree: `${set.id}/${seg.tree}`, leaves: recs.length, jsMs: Math.round(jsMs), wasmMs: Math.round(wasmMs) });
}
const med = (k: "jsMs" | "wasmMs") => [...rows].sort((x, y) => x[k] - y[k])[rows.length >> 1]![k];
const result = {
  at: new Date().toISOString(), node: process.version, wasmBytes: wasmBytes.length, trees: rows.length, allRootsMatchManifest: allRootsOk, proofsIdentical: proofsOk,
  perLookupMedianMs: { js: med("jsMs"), wasm: med("wasmMs") }, allTreesSerialMs: { js: Math.round(totalJs), wasm: Math.round(totalWasm) },
  speedup: Math.round((totalJs / totalWasm) * 10) / 10,
};
writeFileSync("docs/results/wasm-vs-js.json", JSON.stringify({ ...result, rows }, null, 1));
console.log(JSON.stringify(result, null, 1));

