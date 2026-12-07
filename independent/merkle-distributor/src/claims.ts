import { type Bytes, bytesToHex, compare, concat, hashPair, keccak256, uint256 } from "@afterlight/core";
import { leafHash } from "./adapter.ts";

export interface Claim {
  index: bigint;
  account: Bytes;
  amount: bigint;
}

const TAG = new TextEncoder().encode("afterlight/merkle-distributor/synthetic");
const MAX_AMOUNT = 10_000n * 10n ** 18n;

// Seeded and reproducible: claim i is derived from keccak256(tag ‖ seed ‖ i) alone.
export function generateClaims(seed: bigint, n: number): Claim[] {
  const seen = new Set<string>();
  const out: Claim[] = [];
  for (let i = 0; i < n; i++) {
    const h = keccak256(concat(TAG, uint256(seed), uint256(BigInt(i))));
    const account = h.slice(0, 20);
    const key = bytesToHex(account);
    if (seen.has(key)) throw new Error(`account collision at ${i}`);
    seen.add(key);
    out.push({ index: BigInt(i), account, amount: 1n + (BigInt(bytesToHex(h.slice(20))) % MAX_AMOUNT) });
  }
  return out;
}

export function claimsCsv(claims: Claim[]): string {
  return "index,account,amount\n" + claims.map((c) => `${c.index},${bytesToHex(c.account)},${c.amount}`).join("\n") + "\n";
}

// The layout of Uniswap's own merkle-distributor scripts (balance-tree): sorted leaves, pairs hashed layer by
// layer, an odd last node carried up unchanged. Used only to show its root differs from openzeppelin-standard.
export function uniswapLayoutRoot(claims: Claim[]): Bytes {
  let layer = claims.map((c) => leafHash(c.index, c.account, c.amount)).sort(compare);
  while (layer.length > 1) {
    const next: Bytes[] = [];
    for (let i = 0; i < layer.length; i += 2) next.push(i + 1 < layer.length ? hashPair(layer[i]!, layer[i + 1]!) : layer[i]!);
    layer = next;
  }
  return layer[0]!;
}
