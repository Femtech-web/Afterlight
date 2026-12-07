// Where does one person's recovery spend its time? Profiles every local stage of a lookup on the real package
// (no network): integrity hash, gunzip, decode, leaf hashing, tree build, proof, proof check. Network stages
// (retrieval, Ethereum state) are measured separately against real endpoints.
//   node --import tsx scripts/bench/lookup-profile.ts [--dir build/package] [--samples 20]
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import {
  HEADER_BYTES, bytesToHex, compare, decodeBody, decodeHeader, findRecord, hashPair, keccak256, nodeIndexOf, proofFor, rootFromProof,
  sha256Hex, type Bytes, type PackageManifest,
} from "@afterlight/core";
import { blastLeafOf } from "@afterlight/blast";

const opt = (n: string, d: string) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1]! : d; };
const dir = opt("dir", "build/package");
const samples = Number(opt("samples", "20"));
const m = JSON.parse(readFileSync(join(dir, "afterlight.json"), "utf8")) as PackageManifest;
const segs = m.claimSets.flatMap((s) => s.segments.map((g) => ({ set: s.id, ...g })));

const t = () => performance.now();
const stages: Record<string, number[]> = {};
const add = (k: string, v: number) => (stages[k] ??= []).push(v);
let seed = 7;
const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed % n; };

for (let i = 0; i < samples; i++) {
  const seg = segs[rnd(segs.length)]!;
  const file = new Uint8Array(readFileSync(join(dir, seg.path)));
  let a = t(); if (sha256Hex(file) !== seg.sha256) throw new Error("hash"); add("1 sha256 of segment", t() - a);
  a = t(); const h = decodeHeader(file); const body = new Uint8Array(gunzipSync(file.subarray(HEADER_BYTES))); add("2 gunzip", t() - a);
  a = t(); const records = decodeBody(body, h.leafCount, h.rawLength); add("3 decode records", t() - a);
  const target = records[rnd(records.length)]!;
  a = t(); findRecord(records, target.account); add("4 find record", t() - a);
  a = t(); const leaves = records.map(blastLeafOf); add("5 leaf hashes (2 keccak each)", t() - a);
  a = t(); const sorted = [...leaves].sort(compare); add("6 sort leaves", t() - a);
  a = t();
  const L = sorted.length, nodes = new Array<Bytes>(2 * L - 1);
  for (let k = 0; k < L; k++) nodes[2 * L - 2 - k] = sorted[k]!;
  for (let k = L - 2; k >= 0; k--) nodes[k] = hashPair(nodes[2 * k + 1]!, nodes[2 * k + 2]!);
  add("7 internal nodes (1 keccak each)", t() - a);
  const tree = { nodes, leafCount: L, root: nodes[0]! };
  a = t(); const leaf = blastLeafOf(target); const proof = proofFor(tree, nodeIndexOf(tree, leaf)); add("8 proof", t() - a);
  a = t(); if (bytesToHex(rootFromProof(leaf, proof)) !== seg.root.toLowerCase()) throw new Error("root"); add("9 proof check", t() - a);
  add("bytes fetched (KB)", file.length / 1024);
  add("leaves in tree", L);
}
// Raw Keccak throughput, for comparison with alternatives.
const buf = new Uint8Array(64);
let a = t();
for (let i = 0; i < 100_000; i++) keccak256(buf);
const kps = 100_000 / ((t() - a) / 1000);

const med = (v: number[]) => [...v].sort((x, y) => x - y)[v.length >> 1]!;
const out = Object.fromEntries(Object.entries(stages).map(([k, v]) => [k, Math.round(med(v) * 100) / 100]));
const total = Object.entries(out).filter(([k]) => /^\d/.test(k)).reduce((n, [, v]) => n + v, 0);
const result = { at: new Date().toISOString(), node: process.version, samples, medianMs: out, localTotalMs: Math.round(total), keccak64BytesPerSecond: Math.round(kps) };
writeFileSync("docs/results/lookup-profile.json", JSON.stringify(result, null, 1));
console.log(JSON.stringify(result, null, 1));
