// How fast do claims drain a shutdown's payout contract? Balances at fixed Ethereum blocks (archive RPC, 3 requests):
// Blast's two BlastExit contracts (ETH and DAI) and, for comparison, ZKsync Lite's sunset claim contract (ETH).
//   node --import tsx scripts/outreach/timelines.ts [--rpc <archive rpc>] > docs/results/outreach/timelines.json
const RPC = process.argv.includes("--rpc") ? process.argv[process.argv.indexOf("--rpc") + 1]! : "https://eth-mainnet.public.blastapi.io";
const DAI = "0x6b175474e89094c44da98b954eedeac495271d0f";
const series = {
  "blast-contract-1": { address: "0x9d31771458b421c7ea8a06cb8d12663e91617869", dai: true, blocks: [26310000, 26337000, 26360000, 26410000, 26460000, 26510000, 26567189] },
  "blast-contract-2": { address: "0x23ea8c6aceb5673bbd712137ce2aa33db36cb513", dai: true, blocks: [26337000, 26360000, 26410000, 26460000, 26510000, 26567189] },
  "zksync-lite-claim": { address: "0x0a14b696350546110a0d8acdb86226983af9d2a0", dai: false, blocks: [25060000, 25100000, 25200000, 25400000, 25600000, 25800000, 26000000, 26050000, 26100000, 26150000, 26175000, 26225000, 26250000, 26275000, 26300000, 26325000, 26350000, 26375000, 26400000, 26567189] },
};
const hex = (n: number) => `0x${n.toString(16)}`;
async function batch(calls: { method: string; params: unknown[] }[]) {
  const body = calls.map((c, id) => ({ jsonrpc: "2.0", id, ...c }));
  const r = (await (await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json()) as { id: number; result: unknown }[];
  return calls.map((_, i) => r.find((x) => x.id === i)?.result);
}
const out: Record<string, unknown> = { rpc: new URL(RPC).host };
for (const [name, s] of Object.entries(series)) {
  const calls = s.blocks.flatMap((b) => [
    { method: "eth_getBlockByNumber", params: [hex(b), false] },
    { method: "eth_getBalance", params: [s.address, hex(b)] },
    ...(s.dai ? [{ method: "eth_call", params: [{ to: DAI, data: `0x70a08231${s.address.slice(2).padStart(64, "0")}` }, hex(b)] }] : []),
  ]);
  const r = await batch(calls);
  const step = s.dai ? 3 : 2;
  out[name] = { address: s.address, points: s.blocks.map((b, i) => ({
    block: b, time: new Date(Number((r[i * step] as { timestamp: string }).timestamp) * 1000).toISOString(),
    eth: Number(BigInt(r[i * step + 1] as string)) / 1e18,
    ...(s.dai ? { dai: Number(BigInt(r[i * step + 2] as string)) / 1e18 } : {}),
  })) };
  await new Promise((x) => setTimeout(x, 1000));
}
console.log(JSON.stringify(out, null, 1));
