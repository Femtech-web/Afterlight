// Ethereum settlement capacity for Blast claims (modeled). Inputs: every record in the package, one measured claim's
// gas (eth_estimateGas, 99,037), Ethereum's block gas target (30M of a 60M limit; EIP-1559 raises the base fee 12.5% per
// block while blocks run above target), 12-second blocks, and ETH at $1,500 (as in the README and OUTREACH). Records are
// snapshot entitlements: some are already claimed, so these are upper bounds on demand.
//   node --import tsx scripts/bench/settlement-model.ts
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { HEADER_BYTES, decodeBody, decodeHeader, type PackageManifest } from "@afterlight/core";

const GAS = 99_037, TARGET = 30_000_000, BLOCKS_PER_HOUR = 300, ETH_USD = 1_500;
const m = JSON.parse(readFileSync("build/package/afterlight.json", "utf8")) as PackageManifest;
const values: number[] = [];
for (const s of m.claimSets) for (const g of s.segments) {
  const f = new Uint8Array(readFileSync(join("build/package", g.path)));
  const h = decodeHeader(f);
  for (const r of decodeBody(new Uint8Array(gunzipSync(f.subarray(HEADER_BYTES))), h.leafCount, h.rawLength)) values.push((Number(r.a) / 1e18) * ETH_USD + Number(r.b) / 1e18);
}
const share = [0.01, 0.05, 0.1, 0.25];
const hours = (n: number, s: number) => Math.round((n / (Math.floor((TARGET * s) / GAS) * BLOCKS_PER_HOUR)) * 10) / 10;
const byGasPrice = [0.12, 1, 5, 20, 50, 100].map((gwei) => {
  const cost = GAS * gwei * 1e-9 * ETH_USD;
  const worth = values.filter((v) => v > cost);
  return { gwei, claimCostUsd: Math.round(cost * 100) / 100, recordsWorthClaiming: worth.length, valueUsd: Math.round(worth.reduce((a, b) => a + b, 0)),
    hoursToSettleAll: Object.fromEntries(share.map((s) => [`${s * 100}% of block target`, hours(worth.length, s)])) };
});
const big = values.filter((v) => v >= 100).length;
const wave = { accounts: big, gas: big * GAS, shareOfOneHourTarget: Math.round(((big * GAS) / (TARGET * BLOCKS_PER_HOUR)) * 1000) / 10 };
const out = { at: new Date().toISOString(), evidence: "modeled", assumptions: { claimGas: GAS, blockGasTarget: TARGET, blocksPerHour: BLOCKS_PER_HOUR, ethUsd: ETH_USD, records: values.length }, byGasPrice, accountsOver100Usd: { ...wave, hoursAt: Object.fromEntries(share.map((s) => [`${s * 100}%`, hours(big, s)])) } };
writeFileSync("docs/results/settlement-model.json", JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1));
