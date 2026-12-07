// Rebuilds a real sample of exit-certificate leaves from public zkEVM L2 state at the final block (balances, wrapped
// token addresses, bridge token metadata), orders them with the certificate rules, and checks them against proofs
// that end at the local exit root recorded on Ethereum. Reads: a few batched L2 calls, one claimer call, one L1 call.
import { readFileSync } from "node:fs";
import { decodeAbiParameters, encodeFunctionData, parseAbi, type Hex } from "viem";
import { bytesToHex, hexToBytes, keccak256 } from "@afterlight/core";
import { certificateExits, exitLeaf, proofNodes, smtRoot, zkevmLocalExitRoot, type EoaBalances, type HolderBalance } from "@afterlight/polygon-zkevm";
import { BRIDGE, FINAL_L2_BLOCK, L1_RPC, L2_RPC, hex, ledger, one, rpc, save } from "./zkevm-rpc.ts";

const fx = JSON.parse(readFileSync("packages/polygon-zkevm/test/fixtures/mainnet-sample.json", "utf8"));
const ADDRS = ["0x31C798AC8159568D44c7F0C8678bF6FDC4cAF57C", "0x0F4aD7e79Cc980C6e34EeaCf21761481C0ACCE50"] as Hex[];
const ORIGINS = ["0xdAC17F958D2ee523a2206206994597C13D831ec7", "0x455e53CBB86018Ac2B8092FdCd39d8444aFFC3F6", "0x6B175474E89094C44Da98b954EedeAC495271d0F", "0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599"] as Hex[];
const WETH = "0x4F9A0e7FD2Bf6067db6994CF12E4495Df938E6e9" as Hex;
const abi = parseAbi(["function getTokenWrappedAddress(uint32,address) view returns (address)", "function getTokenMetadata(address) view returns (bytes)", "function balanceOf(address) view returns (uint256)"]);
const tag = hex(FINAL_L2_BLOCK);
const ethCall = (to: Hex, data: Hex) => ({ method: "eth_call", params: [{ to, data }, tag] });
const t0 = performance.now();

const wrapped = (await rpc<Hex>(L2_RPC, ORIGINS.map((o) => ethCall(BRIDGE, encodeFunctionData({ abi, functionName: "getTokenWrappedAddress", args: [0, o] }))))).map((r) => `0x${r.slice(-40)}` as Hex);
const tokens = [...wrapped, WETH];
const batch = await rpc<Hex>(L2_RPC, [
  ...ADDRS.flatMap((a) => [{ method: "eth_getBalance", params: [a, tag] }, { method: "eth_getCode", params: [a, tag] }]),
  ...ADDRS.flatMap((a) => tokens.map((t) => ethCall(t, encodeFunctionData({ abi, functionName: "balanceOf", args: [a] })))),
  ...wrapped.map((t) => ethCall(BRIDGE, encodeFunctionData({ abi, functionName: "getTokenMetadata", args: [t] }))),
]);
const metadata = new Map<string, Hex>();
wrapped.forEach((t, i) => metadata.set(t.toLowerCase(), decodeAbiParameters([{ type: "bytes" }], batch[ADDRS.length * 2 + ADDRS.length * tokens.length + i]!)[0]));

const eoas: EoaBalances[] = [];
const holders: HolderBalance[] = [];
ADDRS.forEach((a, k) => {
  if (batch[k * 2 + 1] !== "0x") throw new Error(`${a} has code`);
  const bal = (i: number) => BigInt(batch[ADDRS.length * 2 + k * tokens.length + i]!);
  eoas.push({ address: a, eth: BigInt(batch[k * 2]!), tokens: wrapped.map((w, i) => ({ wrapped: w, originNetwork: 0, originToken: ORIGINS[i]!, amount: bal(i) })) });
  holders.push({ address: a, amount: bal(4), originNetwork: 0, originToken: "0x0000000000000000000000000000000000000000" });
});
const exits = certificateExits(eoas, holders, metadata);
const readMs = performance.now() - t0;

// One more proof from Polygon's claimer for an exit already listed for this address (POL, deposit 242424).
const extra = (await (await fetch("https://zkevm-claims.polygon.technology/claimer/v1/claim-params?dest_address=0x31C798AC8159568D44c7F0C8678bF6FDC4cAF57C&deposit_count=242424")).json()) as { claims: { smt_proof_local_exit_root: Hex[] }[] };
const proofs = new Map<number, Hex[]>(fx.claims.map((c: { deposit_count: number; smt_proof_local_exit_root: Hex[] }) => [c.deposit_count, c.smt_proof_local_exit_root]));
proofs.set(242424, extra.claims[0]!.smt_proof_local_exit_root);

const ler = await zkevmLocalExitRoot(async (to, data) => one<Hex>(L1_RPC, "eth_call", [{ to, data }, "latest"]));
const claimerList = (fx.bridges0x31c7 as { deposit_count: number; origin_token_address: string; amount: string; metadata: string }[]).sort((a, b) => a.deposit_count - b.deposit_count);
const mine = exits.filter((e) => e.destinationAddress === ADDRS[0]);
const positions = [242422, 242423, 242424, 242425, 242426, 990351];
const checks = mine.map((e, i) => {
  const c = claimerList[i]!;
  const leaf = exitLeaf(e);
  const idx = positions[i]!;
  const proof = proofs.get(idx);
  return {
    depositCount: idx, originToken: e.originToken, amount: e.amount,
    sameAsClaimerListing: c.deposit_count === idx && c.origin_token_address.toLowerCase() === e.originToken.toLowerCase() && c.amount === e.amount && c.metadata === bytesToHex(keccak256(hexToBytes(e.metadata))),
    reachesEthereumRoot: proof ? bytesToHex(smtRoot(leaf, proof, idx)) === ler : null,
  };
});
// Leaves without their own proof are the level-0 siblings carried by their neighbours' proofs.
const leafAt = (i: number) => exitLeaf(mine[positions.indexOf(i)]!);
const siblings = {
  "242423 (USDT) = sibling 0 of 242422's proof": bytesToHex(leafAt(242423)) === proofs.get(242422)![0],
  "242425 (DAI) = sibling 0 of 242424's proof": bytesToHex(leafAt(242425)) === proofs.get(242424)![0],
};
const n22 = proofNodes(leafAt(242422), proofs.get(242422)!, 242422);
const n24 = proofNodes(leafAt(242424), proofs.get(242424)!, 242424);
const overlap = [...n22.keys()].filter((k) => n24.has(k));
const consistentOverlap = overlap.every((k) => n22.get(k) === n24.get(k));
const other = exits.find((e) => e.destinationAddress === ADDRS[1])!;

const out = {
  what: "certificate leaves rebuilt from public L2 state at block 33391890, checked against Ethereum's local exit root",
  evidence: "benchmarked",
  l2Rpc: L2_RPC, finalBlock: FINAL_L2_BLOCK, ethereumLocalExitRoot: ler,
  wrappedTokens: Object.fromEntries(ORIGINS.map((o, i) => [o, wrapped[i]])),
  metadataHashes: Object.fromEntries([...metadata].map(([k, v]) => [k, bytesToHex(keccak256(hexToBytes(v)))])),
  orderRule: "EOAs by address; ETH, then tokens by L2 wrapped address; then WETH holders by address",
  address0x31c7: checks, siblingChecks: siblings, proofOverlap: { nodes: overlap.length, consistent: consistentOverlap },
  address0x0f4a: { amount: other.amount, reachesEthereumRoot: bytesToHex(smtRoot(exitLeaf(other), proofs.get(117905)!, 117905)) === ler },
  readMs: Math.round(readMs), ledger,
};
console.log(JSON.stringify(out, null, 1));
console.log("saved", save("certificate-sample", out));
