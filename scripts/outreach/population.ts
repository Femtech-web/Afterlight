// Who is owed what, and who has claimed: aggregates over all of Blast's records (from the package, local) joined with
// the claims history (scripts/outreach/claims.ts). Only aggregates are written: no list of unclaimed accounts.
//   node --import tsx scripts/outreach/population.ts [--package build/package] [--claims private-notes/outreach-data/blast-claims.json] [--eth-usd 1600]
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { HEADER_BYTES, bytesToHex, decodeBody, decodeHeader, type PackageManifest } from "@afterlight/core";
import { gunzipOne } from "../../packages/cli/src/gzip.ts";

const arg = (k: string, d: string) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1]! : d);
const dir = arg("--package", "build/package");
const claims = JSON.parse(readFileSync(arg("--claims", "private-notes/outreach-data/blast-claims.json"), "utf8"));
const P = Number(arg("--eth-usd", "1600"));
const m = JSON.parse(readFileSync(join(dir, "afterlight.json"), "utf8")) as PackageManifest;
const EDGES = [0, 0.01, 1, 10, 100, 1000, 10000, 100000, Infinity];
const bucket = (v: number) => EDGES.findIndex((e, i) => v >= e && v < EDGES[i + 1]!);
const label = (i: number) => `$${EDGES[i]}–${EDGES[i + 1] === Infinity ? "∞" : `$${EDGES[i + 1]}`}`;
const wei = (x: bigint | string) => Number(BigInt(x)) / 1e18;

const report: Record<string, unknown> = { ethUsd: P, package: m.claimSets.map((s) => s.id), sets: {} };
for (const set of m.claimSets) {
  const id = set.id === "blast-balances" ? "contract-1" : "contract-2";
  const rec = new Map<string, { eth: number; dai: bigint; reds: string[] }>();
  for (const seg of set.segments) {
    const f = readFileSync(join(dir, seg.path));
    const h = decodeHeader(f);
    for (const r of decodeBody(gunzipOne(f.subarray(HEADER_BYTES), h.rawLength), h.leafCount, h.rawLength)) {
      rec.set(bytesToHex(r.account), { eth: wei(r.a), dai: r.b, reds: r.list.map(bytesToHex) });
    }
  }
  const byRedeemer = new Map<string, string[]>();
  for (const [a, r] of rec) for (const x of r.reds) byRedeemer.set(x, [...(byRedeemer.get(x) ?? []), a]);

  // Resolve claims sent through contracts: the payee is the account itself or one of its redeemers, and the DAI paid
  // equals the account's DAI entitlement. Ambiguous matches stay unresolved.
  const c = claims.contracts[id];
  const claimed = new Set<string>();
  let resolved = 0, ambiguous = 0;
  for (const row of c.rows) {
    const [, , , kind, paidTo, daiWei, account] = row as [number, number, string, string, string, string, string | null];
    if (kind === "direct") { claimed.add(account!); continue; }
    const cands = [paidTo, ...(byRedeemer.get(paidTo) ?? [])].filter((a) => rec.get(a)?.dai === BigInt(daiWei) && !claimed.has(a));
    if (cands.length === 1) { claimed.add(cands[0]!); resolved++; } else ambiguous++;
  }

  const value = (r: { eth: number; dai: bigint }) => r.eth * P + wei(r.dai);
  const rows = EDGES.slice(0, -1).map(() => ({ records: 0, valueUsd: 0, smartWallet: 0, claimed: 0, claimedUsd: 0 }));
  const vals: number[] = [];
  let eth = 0, dai = 0, smart = 0, smartUsd = 0, oneRedeemer = 0;
  for (const [a, r] of rec) {
    const v = value(r);
    vals.push(v); eth += r.eth; dai += wei(r.dai);
    const b = rows[bucket(v)]!;
    b.records++; b.valueUsd += v;
    if (r.reds.length) { b.smartWallet++; smart++; smartUsd += v; if (r.reds.length === 1) oneRedeemer++; }
    if (claimed.has(a)) { b.claimed++; b.claimedUsd += v; }
  }
  vals.sort((x, y) => x - y);
  const q = (p: number) => Number(vals[Math.floor(p * (vals.length - 1))]!.toFixed(4));
  const total = vals.reduce((s, v) => s + v, 0);
  const over100 = [...rec].filter(([, r]) => value(r) >= 100);
  const conc: Record<string, { redeemers: number; accounts: number; valueUsd: number }> = {};
  for (const [, accs] of byRedeemer) {
    const k = accs.length === 1 ? "1" : accs.length <= 5 ? "2-5" : accs.length <= 20 ? "6-20" : accs.length <= 100 ? "21-100" : ">100";
    const e = (conc[k] ??= { redeemers: 0, accounts: 0, valueUsd: 0 });
    e.redeemers++; e.accounts += accs.length; e.valueUsd += accs.reduce((s, a) => s + value(rec.get(a)!), 0);
  }
  const ge100Grid = Object.fromEntries([1400, 1436, 1500, 1600, 1700, 2000].map((p) => [p, [...rec.values()].filter((r) => r.eth * p + wei(r.dai) >= 100).length]));
  (report.sets as Record<string, unknown>)[id] = {
    contract: set.contract, records: rec.size, eth: Number(eth.toFixed(4)), dai: Math.round(dai), valueUsd: Math.round(total),
    smartWalletAccounts: smart, smartWalletUsd: Math.round(smartUsd), smartWalletsWithOneRedeemer: oneRedeemer,
    valueQuantilesUsd: { p50: q(0.5), p75: q(0.75), p90: q(0.9), p99: q(0.99), p999: q(0.999) },
    claims: { total: c.rows.length, direct: c.direct, viaContractResolved: resolved, viaContractUnresolved: ambiguous, accountsKnownClaimed: claimed.size },
    buckets: rows.map((b, i) => ({ range: label(i), ...b, valueUsd: Math.round(b.valueUsd), claimedUsd: Math.round(b.claimedUsd),
      pctRecords: +(100 * b.records / rec.size).toFixed(2), pctValue: +(100 * b.valueUsd / total).toFixed(2),
      pctClaimed: b.records ? +(100 * b.claimed / b.records).toFixed(2) : 0, pctValueClaimed: b.valueUsd ? +(100 * b.claimedUsd / b.valueUsd).toFixed(2) : 0 })),
    atLeast100Usd: {
      accounts: over100.length, knownClaimed: over100.filter(([a]) => claimed.has(a)).length,
      unclaimedUsd: Math.round(over100.filter(([a]) => !claimed.has(a)).reduce((s, [, r]) => s + value(r), 0)),
      smartWallets: over100.filter(([, r]) => r.reds.length).length,
      countByEthPrice: ge100Grid,
    },
    redeemerConcentration: conc, distinctRedeemers: byRedeemer.size, mostAccountsForOneRedeemer: Math.max(0, ...[...byRedeemer.values()].map((x) => x.length)),
    topShare: { top10Usd: Math.round(vals.slice(-10).reduce((s, v) => s + v, 0)), top100Usd: Math.round(vals.slice(-100).reduce((s, v) => s + v, 0)), top1000Usd: Math.round(vals.slice(-1000).reduce((s, v) => s + v, 0)) },
  };
}
console.log(JSON.stringify(report, null, 1));
