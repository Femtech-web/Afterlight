// Compute cost of the tree side at mainnet scale: the real L2 frontier (62,258 leaves) plus 953,550 synthetic
// certificate leaves (the upper bound), built once, then proofs. Local only.
import { readFileSync } from "node:fs";
import type { Hex } from "viem";
import { bytesToHex, hexToBytes, keccak256, uint256 } from "@afterlight/core";
import { ExitTree, appendToFrontier, frontierRoot, smtRoot } from "@afterlight/polygon-zkevm";
import { save } from "./zkevm-rpc.ts";

const fx = JSON.parse(readFileSync("packages/polygon-zkevm/test/fixtures/mainnet-sample.json", "utf8"));
const branch = (fx.frontier.branch as Hex[]).map(hexToBytes);
const base = fx.frontier.count as number;
const n = Number(process.env.LEAVES ?? 953_550);
const leaves = Array.from({ length: n }, (_, i) => keccak256(uint256(BigInt(i))));

let t0 = performance.now();
const tree = new ExitTree(branch, base, leaves);
const buildMs = performance.now() - t0;
const root = tree.root();
t0 = performance.now();
const viaContract = appendToFrontier(branch, base, leaves);
const appendMs = performance.now() - t0;
t0 = performance.now();
let ok = 0;
for (let k = 0; k < 1000; k++) { const i = base + Math.floor((k * n) / 1000); if (bytesToHex(smtRoot(leaves[i - base]!, tree.proof(i), i)) === bytesToHex(root)) ok++; }
const proofMs = (performance.now() - t0) / 1000;

const out = {
  what: "exit tree compute at mainnet scale (real frontier + synthetic certificate leaves)", evidence: "benchmarked",
  machine: `${process.platform}/${process.arch}, node ${process.version}`,
  leaves: n, base, buildSeconds: +(buildMs / 1000).toFixed(2), contractStyleAppendSeconds: +(appendMs / 1000).toFixed(2),
  rootsAgree: bytesToHex(root) === bytesToHex(frontierRoot(viaContract.branch, viaContract.count)), proofsVerified: `${ok}/1000`,
  msPerProof: +proofMs.toFixed(3), heapMB: Math.round(process.memoryUsage().heapUsed / 1e6), rssMB: Math.round(process.memoryUsage().rss / 1e6),
};
console.log(JSON.stringify(out, null, 1));
console.log("saved", save("tree-scale", out));
