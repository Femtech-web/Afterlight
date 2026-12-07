// Are unclaimed accounts alive on Ethereum? A small, deterministic sample of contract-1 accounts worth >= $100 that had
// not claimed by the claims history (scripts/outreach/claims.ts), re-checked with claimed() now. For each: contract or
// EOA on Ethereum, transactions sent before claims opened and since, and ETH held. For smart wallets the same is read
// for the redeemer, who is the one who can claim. Read-only, batched (50 per request, 1 s apart), archive RPC.
// Writes only aggregates; the sample is reproducible (lowest keccak256(address) first), so no address list is stored.
//   node --import tsx scripts/outreach/activity.ts [--rpc <archive rpc>] > docs/results/outreach/activity-sample.json
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { HEADER_BYTES, bytesToHex, decodeBody, decodeHeader, keccak256, hexToBytes, type PackageManifest } from "@afterlight/core";
import { gunzipOne } from "../../packages/cli/src/gzip.ts";

const arg = (k: string, d: string) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1]! : d);
const RPC = arg("--rpc", "https://eth-mainnet.public.blastapi.io");
const P = Number(arg("--eth-usd", "1500"));
const OPEN = 26310306; // first BlastExit claim, 2026-10-31 04:18 UTC
const SNAP = 26567189; // the block of the README's unclaimed figure, 2026-12-05
const C1 = "0x9d31771458b421c7ea8a06cb8d12663e91617869";
const tiers = { "100-10k": [100, 10000, 60], ">=10k": [10000, Infinity, 40], "smart-wallet >=100": [100, Infinity, 40] } as const;

const claims = JSON.parse(readFileSync("private-notes/outreach-data/blast-claims.json", "utf8")).contracts["contract-1"];
const claimedSoFar = new Set<string>(claims.rows.map((r: unknown[]) => r[6]).filter(Boolean));
const m = JSON.parse(readFileSync("build/package/afterlight.json", "utf8")) as PackageManifest;
const set = m.claimSets.find((s) => s.id === "blast-balances")!;
const pool: Record<string, { a: string; k: string; red?: string }[]> = { "100-10k": [], ">=10k": [], "smart-wallet >=100": [] };
for (const seg of set.segments) {
  const f = readFileSync(join("build/package", seg.path));
  const h = decodeHeader(f);
  for (const r of decodeBody(gunzipOne(f.subarray(HEADER_BYTES), h.rawLength), h.leafCount, h.rawLength)) {
    const v = (Number(r.a) / 1e18) * P + Number(r.b) / 1e18;
    const a = bytesToHex(r.account);
    if (v < 100 || claimedSoFar.has(a)) continue;
    const k = bytesToHex(keccak256(r.account));
    if (r.list.length) pool["smart-wallet >=100"]!.push({ a, k, red: bytesToHex(r.list[0]!) });
    else pool[v >= 10000 ? ">=10k" : "100-10k"]!.push({ a, k });
  }
}

// The same keys on other EVM chains: nonce at the time claims opened and at the snapshot, located by block time.
const OTHER = { base: "https://base-mainnet.public.blastapi.io", arbitrum: "https://arbitrum-one.public.blastapi.io" } as const;
const rpc1 = async (url: string, method: string, params: unknown[]) =>
  ((await (await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json()) as { result: never }).result;
async function blockAt(url: string, t: number): Promise<number> {
  const blk = async (n: number | "latest") => { const b = await rpc1(url, "eth_getBlockByNumber", [n === "latest" ? n : `0x${n.toString(16)}`, false]) as { number: string; timestamp: string }; return [Number(b.number), Number(b.timestamp)] as const; };
  let lo = 1, hi = (await blk("latest"))[0];
  while (hi - lo > 1) { const mid = Math.floor((lo + hi) / 2); if ((await blk(mid))[1] <= t) lo = mid; else hi = mid; }
  return lo; // the last block at or before t
}
const T_OPEN = 1793420315, T_SNAP = 1796512367; // timestamps of OPEN and SNAP on Ethereum
const other: Record<string, [number, number]> = {};
for (const [name, url] of Object.entries(OTHER)) other[name] = [await blockAt(url, T_OPEN), await blockAt(url, T_SNAP)];

let id = 0;
const calls: { id: number; method: string; params: unknown[]; url?: string }[] = [];
const ask = (method: string, params: unknown[], url?: string) => { calls.push({ id: id, method, params, url }); return id++; };
const plan = Object.entries(tiers).map(([name, [, , n]]) => {
  const picked = pool[name]!.sort((x, y) => (x.k < y.k ? -1 : 1)).slice(0, n);
  return { name, poolSize: pool[name]!.length, picked: picked.map((p) => {
    const who = p.red ?? p.a;
    return {
      claimed: ask("eth_call", [{ to: C1, data: `0xc884ef83${p.a.slice(2).padStart(64, "0")}` }, "latest"]),
      code: ask("eth_getCode", [who, "latest"]),
      n0: ask("eth_getTransactionCount", [who, `0x${OPEN.toString(16)}`]),
      n1: ask("eth_getTransactionCount", [who, `0x${SNAP.toString(16)}`]),
      bal: ask("eth_getBalance", [who, `0x${SNAP.toString(16)}`]),
      else: Object.entries(OTHER).map(([name, url]) => [
        ask("eth_getTransactionCount", [who, `0x${other[name]![0].toString(16)}`], url),
        ask("eth_getTransactionCount", [who, `0x${other[name]![1].toString(16)}`], url),
      ]),
    };
  }) };
});
const res = new Map<number, string>();
for (let pass = 0; pass < 4; pass++) {
  for (const url of [RPC, ...Object.values(OTHER)]) {
  const todo = calls.filter((c) => !res.has(c.id) && (c.url ?? RPC) === url);
  for (let i = 0; i < todo.length; i += 50) {
    const body = todo.slice(i, i + 50).map(({ id, method, params }) => ({ jsonrpc: "2.0", id, method, params }));
    try {
      const r = (await (await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json()) as { id: number; result?: string }[];
      for (const x of r) if (typeof x.result === "string") res.set(x.id, x.result);
    } catch { /* retried in the next pass */ }
    await new Promise((s) => setTimeout(s, 1000 * (pass + 1)));
  }
  }
}
const out: Record<string, unknown> = { rpc: new URL(RPC).host, otherChains: Object.fromEntries(Object.entries(OTHER).map(([k, u]) => [k, { rpc: new URL(u).host, blocks: other[k] }])), blocks: { claimsOpened: OPEN, snapshot: SNAP }, ethUsd: P, calls: calls.length, tiers: {} };
for (const t of plan) {
  const c = { sampled: t.picked.length, poolSize: t.poolSize, errors: 0, claimedSinceHistory: 0, contractOnEthereum: 0, eip7702Delegated: 0,
    neverSentEthereumTx: 0, sentTxBeforeClaimsOpened: 0, sentTxSinceClaimsOpened: 0, holdsOver0_001Eth: 0,
    sentTxSinceClaimsOpenedOnBaseOrArbitrum: 0, sentTxSinceClaimsOpenedAnywhereChecked: 0, everSentTxAnywhereChecked: 0 };
  for (const p of t.picked) {
    const [cl, code, n0, n1, bal] = [p.claimed, p.code, p.n0, p.n1, p.bal].map((i) => res.get(i));
    if ([cl, code, n0, n1, bal].some((x) => x === undefined)) { c.errors++; continue; }
    if (BigInt(cl!) === 1n) { c.claimedSinceHistory++; continue; }
    if (code!.startsWith("0xef0100")) c.eip7702Delegated++; else if (code!.length > 2) c.contractOnEthereum++;
    const [a, b] = [Number(BigInt(n0!)), Number(BigInt(n1!))];
    if (b === 0) c.neverSentEthereumTx++;
    if (a > 0) c.sentTxBeforeClaimsOpened++;
    if (b > a) c.sentTxSinceClaimsOpened++;
    if (BigInt(bal!) > 10n ** 15n) c.holdsOver0_001Eth++;
    const o = p.else.map(([x, y]) => [res.get(x!), res.get(y!)].map((v) => (v === undefined ? undefined : Number(BigInt(v)))));
    const elsewhere = o.some(([x, y]) => x !== undefined && y !== undefined && y > x);
    if (elsewhere) c.sentTxSinceClaimsOpenedOnBaseOrArbitrum++;
    if (elsewhere || b > a) c.sentTxSinceClaimsOpenedAnywhereChecked++;
    if (b > 0 || o.some(([, y]) => (y ?? 0) > 0)) c.everSentTxAnywhereChecked++;
  }
  (out.tiers as Record<string, unknown>)[t.name] = { subject: t.name.startsWith("smart") ? "first redeemer of the smart wallet" : "the account", ...c };
}
console.log(JSON.stringify(out, null, 1));
