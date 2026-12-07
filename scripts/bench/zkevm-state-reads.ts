// Cost of the per-address route on real endpoints: one batch of balance reads at the final block and one Transfer
// log window for the main wrapped tokens. Two L2 requests; the numbers feed the extrapolation in POLYGON-ZKEVM.md.
import { readFileSync } from "node:fs";
import { decodeAbiParameters, type Hex } from "viem";
import { BRIDGE, FINAL_L2_BLOCK, L2_RPC, hex, ledger, one, rpc, save } from "./zkevm-rpc.ts";

const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const TOKENS = ["0x1e4a5963abfd975d8c9021ce480b42188849d41d", "0x22b21beddef74fe62f031d2c5c8f7a9f8a4b304d", "0xc5015b9d9161dca7e18e32f6f25c4ad850731fd4", "0xea034fb02eb1808c2cc3adbc15f447b93cbe08e1", "0x4F9A0e7FD2Bf6067db6994CF12E4495Df938E6e9"];
const logs = JSON.parse(readFileSync(`archive/research/polygon/bench-cache/bridge-events-${FINAL_L2_BLOCK - 300_000 + 1}-${FINAL_L2_BLOCK}.json`, "utf8")) as { data: Hex }[];
const addrs = [...new Set(logs.map((l) => (decodeAbiParameters([{ type: "uint8" }, { type: "uint32" }, { type: "address" }, { type: "uint32" }, { type: "address" }], l.data)[4] as string).toLowerCase()))].slice(0, 100);

let t0 = performance.now();
const balances = await rpc<Hex>(L2_RPC, addrs.map((a) => ({ method: "eth_getBalance", params: [a, hex(FINAL_L2_BLOCK)] })));
const balanceMs = performance.now() - t0;

t0 = performance.now();
const from = FINAL_L2_BLOCK - 9_999;
const transfers = await one<{ topics: Hex[] }[]>(L2_RPC, "eth_getLogs", [{ address: TOKENS, topics: [TRANSFER], fromBlock: hex(from), toBlock: hex(FINAL_L2_BLOCK) }]);
const logsMs = performance.now() - t0;
const parties = new Set(transfers.flatMap((l) => [l.topics[1], l.topics[2]].map((t) => `0x${t!.slice(26)}`)));

const out = {
  what: "per-address route: balance reads at the final block and wrapped-token Transfer logs", evidence: "benchmarked", l2Rpc: L2_RPC, bridge: BRIDGE,
  balanceBatch: { addresses: addrs.length, nonZero: balances.filter((b) => BigInt(b) > 0n).length, ms: Math.round(balanceMs), msPerAddress: +(balanceMs / addrs.length).toFixed(1) },
  transferWindow: { tokens: TOKENS.length, blocks: [from, FINAL_L2_BLOCK], logs: transfers.length, distinctParties: parties.size, ms: Math.round(logsMs) },
  ledger,
};
console.log(JSON.stringify(out, null, 1));
console.log("saved", save("state-reads", out));
