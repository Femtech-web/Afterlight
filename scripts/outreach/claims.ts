// Every successful BlastExit claim so far, from public Ethereum data. BlastExit emits no event, but each claim pays DAI
// with DAI.transfer (a Transfer log even for 0 DAI), so DAI transfers out of each contract are the claims, including
// those sent through a Safe or a batch contract. Direct calls also give the account and ETH amount from calldata.
// Four Blockscout calls in total (a tx list and a DAI transfer list per contract), or a folder of those responses.
//   node --import tsx scripts/outreach/claims.ts [--cache <dir>] > private-notes/outreach-data/blast-claims.json
import { mkdirSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BLAST_EXIT, DAI } from "@afterlight/blast";

const CLAIM = "0x06301e28";
const cache = process.argv.includes("--cache") ? process.argv[process.argv.indexOf("--cache") + 1]! : undefined;
type Tx = { hash: string; blockNumber: string; timeStamp: string; from: string; input: string; isError: string; gasUsed: string; gasPrice: string };
type Tok = { hash: string; blockNumber: string; timeStamp: string; from: string; to: string; value: string };

async function get<T>(name: string, url: string): Promise<T[]> {
  const file = cache ? join(cache, name) : undefined;
  if (file && existsSync(file)) return JSON.parse(readFileSync(file, "utf8")).result;
  const res = await fetch(url);
  const body = await res.text();
  if (file) { mkdirSync(cache!, { recursive: true }); writeFileSync(file, body); }
  const j = JSON.parse(body);
  if (!Array.isArray(j.result)) throw new Error(`${url}: ${j.message}`);
  if (j.result.length >= 10000) throw new Error(`${url}: 10,000 rows, the response may be truncated`);
  return j.result;
}

const API = "https://eth.blockscout.com/api?module=account";
const out: Record<string, unknown> = { source: "eth.blockscout.com (txlist + tokentx for DAI), one call each per contract", contracts: {} };
for (const c of Object.values(BLAST_EXIT)) {
  const a = c.address.toLowerCase();
  const txs = await get<Tx>(`txlist_${c.address}.json`, `${API}&action=txlist&address=${c.address}&sort=asc&offset=10000&page=1`);
  const dai = await get<Tok>(`dai_${c.address}.json`, `${API}&action=tokentx&address=${c.address}&contractaddress=${DAI}&sort=asc&offset=10000&page=1`);
  const direct = new Map<string, { account: string; eth: string }>();
  for (const t of txs) {
    if (t.isError !== "0" || !t.input.startsWith(CLAIM)) continue;
    const i = t.input.slice(10);
    direct.set(t.hash, { account: `0x${i.slice(24, 64)}`, eth: BigInt(`0x${i.slice(64, 128)}`).toString() });
  }
  const funded = dai.filter((t) => t.to.toLowerCase() === a);
  const fees = txs.filter((t) => direct.has(t.hash)).map((t) => Number(BigInt(t.gasUsed) * BigInt(t.gasPrice)) / 1e18).sort((x, y) => x - y);
  const pct = (p: number) => fees[Math.floor(p * (fees.length - 1))];
  // [block, unix time, tx, kind, paid to (the sender of the claim), DAI wei, account (direct only), ETH wei (direct only)]
  const rows = dai.filter((t) => t.from.toLowerCase() === a).map((t) => {
    const d = direct.get(t.hash);
    return [Number(t.blockNumber), Number(t.timeStamp), t.hash, d ? "direct" : "via-contract", t.to.toLowerCase(), t.value, d?.account ?? null, d?.eth ?? null];
  });
  const byDay: Record<string, number> = {};
  for (const r of rows) { const d = new Date((r[1] as number) * 1000).toISOString().slice(0, 10); byDay[d] = (byDay[d] ?? 0) + 1; }
  (out.contracts as Record<string, unknown>)[c.id] = {
    address: c.address,
    firstTx: txs[0] && { block: Number(txs[0].blockNumber), time: new Date(Number(txs[0].timeStamp) * 1000).toISOString() },
    daiFunded: funded.map((t) => ({ block: Number(t.blockNumber), wei: t.value })),
    claims: rows.length, direct: rows.filter((r) => r[3] === "direct").length,
    viaContractTxs: new Set(rows.filter((r) => r[3] === "via-contract").map((r) => r[2])).size,
    failedClaimTxs: txs.filter((t) => t.isError !== "0" && t.input.startsWith(CLAIM)).length,
    directClaimFeeEth: { p10: pct(0.1), p50: pct(0.5), p90: pct(0.9) },
    lastBlock: rows.at(-1)?.[0], perDay: byDay,
    columns: ["block", "time", "tx", "kind", "paidTo", "daiWei", "account", "ethWei"], rows,
  };
}
console.log(JSON.stringify(out));
