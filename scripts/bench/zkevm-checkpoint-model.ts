// How much of the certificate part of zkEVM's exit tree is pinned by proofs already published on Ethereum. Each L1
// claim of a zkEVM exit carries a 32-node proof; with it, a level-k subtree root is known whenever its level-(k+1)
// parent holds a claimed leaf. A rebuilt chunk whose root matches is verified on its own, without the full list.
// Local computation over saved ClaimEvent logs; no requests.
import { readdirSync, readFileSync } from "node:fs";
import { save } from "./zkevm-rpc.ts";

const DIR = "archive/research/polygon/l1-claims";
const BASE = 62_258, N_LOW = 999_425, N_HIGH = 1_015_808;
const indices = new Set<number>();
const txs = new Set<string>();
let blocks: [number, number] = [Infinity, 0];
for (const f of readdirSync(DIR).filter((f) => f.endsWith(".json"))) {
  const d = JSON.parse(readFileSync(`${DIR}/${f}`, "utf8")) as { result: { data: string; transactionHash: string; blockNumber: string }[] };
  for (const l of d.result ?? []) {
    const g = BigInt(`0x${l.data.slice(2, 66)}`);
    if ((g >> 64n) & 1n || ((g >> 32n) & 0xffffffffn) !== 0n) continue;
    const i = Number(g & 0xffffffffn);
    if (i < BASE) continue;
    indices.add(i); txs.add(l.transactionHash);
    const b = Number(BigInt(l.blockNumber));
    blocks = [Math.min(blocks[0], b), Math.max(blocks[1], b)];
  }
}

const coverage = (n: number) => Array.from({ length: 21 }, (_, k) => {
  const parents = new Set([...indices].filter((i) => i < n).map((i) => Math.floor(i / 2 ** (k + 1))));
  let total = 0, known = 0;
  for (let j = Math.floor(BASE / 2 ** k); j * 2 ** k < n; j++) { total++; if (parents.has(Math.floor(j / 2))) known++; }
  return { level: k, chunkLeaves: 2 ** k, chunks: total, rootsKnown: known, share: +(known / total).toFixed(3) };
});

const out = {
  what: "subtree roots of the certificate part pinned by proofs inside L1 claims (model over observed claim indices)",
  evidence: "modeled", claimsObserved: indices.size, claimTransactions: txs.size, l1Blocks: blocks,
  gap: "L1 blocks 26,024,360-26,539,999 were not fetched (Blockscout rate limit), so this undercounts claims",
  certificateLeaves: [N_LOW - BASE, N_HIGH - BASE],
  coverageAtLowerBound: coverage(N_LOW),
  toUse: "each claim's proof is in its claimAsset calldata: one transaction read per claim (or one warehouse query)",
};
console.log(JSON.stringify({ ...out, coverageAtLowerBound: out.coverageAtLowerBound.filter((c) => [0, 4, 8, 9, 10, 12, 14, 16, 20].includes(c.level)) }, null, 1));
console.log("saved", save("checkpoint-model", out));
