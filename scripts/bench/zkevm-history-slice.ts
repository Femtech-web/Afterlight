// Selective reconstruction of the pre-certificate part of zkEVM's local exit tree: the bridge frontier at block A
// (33 storage reads) plus the BridgeEvent logs of (A, final] rebuild the tree; the result must equal the root
// Ethereum recorded before the certificate (0x1fe9…2345). Unclaimed exits in the slice are then claimable
// against that older root, using an exit-root pair Ethereum still knows, without Polygon's claimer.
//   SPAN=300000 node --import tsx scripts/bench/zkevm-history-slice.ts           (a slice)
//   START=0 OUT=history-full PAUSE_MS=1000 node --import tsx scripts/bench/zkevm-history-slice.ts   (the whole chain;
//   ~3,340 paced log requests, cached per million blocks under archive/ so an interrupted run resumes)
import { readFileSync } from "node:fs";
import { decodeAbiParameters, decodeFunctionResult, encodeFunctionData, parseAbi, type Hex } from "viem";
import { bytesToHex, concat, hexToBytes, keccak256 } from "@afterlight/core";
import { ExitTree, ZKEVM, ZKEVM_ABI, appendToFrontier, frontierRoot, leafValue, rollupTreeProof, smtRoot } from "@afterlight/polygon-zkevm";
import { BRIDGE, FINAL_L2_BLOCK, L1_RPC, L2_RPC, cached, hex, ledger, one, rpc, save } from "./zkevm-rpc.ts";

const A = process.env.START !== undefined ? Number(process.env.START) : FINAL_L2_BLOCK - Number(process.env.SPAN ?? 300_000);
const SPAN = FINAL_L2_BLOCK - A;
const L1_ARCHIVE = process.env.L1_ARCHIVE_RPC ?? "https://eth.drpc.org";
const BEFORE_CERTIFICATE = 25_624_359;
const PRE_CERT_ROOT = "0x1fe95a025ab34d5ced83f739cf99eb47bf830eb8eb316a39c4ae404ecc352345";
const TOPIC = "0x501781209a1f8899323b96b4ef08b168df93e0a90c673d1e4cce39366cb62f9b";
const MULTICALL = "0xcA11bde05977b3631167028862bE2a173976CA11";
const fx = JSON.parse(readFileSync("packages/polygon-zkevm/test/fixtures/mainnet-sample.json", "utf8"));
const t = { frontierMs: 0, logsMs: 0, decodeMs: 0, treeMs: 0 };
let t0 = performance.now();

const slots = await cached(`frontier-${A}`, () => rpc<Hex>(L2_RPC, Array.from({ length: 33 }, (_, i) => ({ method: "eth_getStorageAt", params: [BRIDGE, hex(51 + i), hex(A)] }))));
const branchA = slots.slice(0, 32).map(hexToBytes);
const countA = Number(BigInt(slots[32]!));
t.frontierMs = performance.now() - t0;

t0 = performance.now();
type Log = { data: Hex; blockNumber: Hex };
const logs: Log[] = [];
for (let w = A + 1; w <= FINAL_L2_BLOCK; w += 1_000_000) {
  const end = Math.min(w + 999_999, FINAL_L2_BLOCK);
  logs.push(...(await cached(`bridge-events-${w}-${end}`, async () => {
    const out: Log[] = [];
    for (let from = w; from <= end; from += 10_000) {
      out.push(...(await one<Log[]>(L2_RPC, "eth_getLogs", [{ address: BRIDGE, topics: [TOPIC], fromBlock: hex(from), toBlock: hex(Math.min(from + 9_999, end)) }])));
    }
    return out;
  })));
  process.stderr.write(`\rL2 blocks to ${end}: ${logs.length} bridge events`);
}
t.logsMs = performance.now() - t0;

t0 = performance.now();
const exits = logs.map((l) => {
  const [leafType, originNetwork, originToken, destinationNetwork, destinationAddress, amount, metadata, depositCount] = decodeAbiParameters(
    [{ type: "uint8" }, { type: "uint32" }, { type: "address" }, { type: "uint32" }, { type: "address" }, { type: "uint256" }, { type: "bytes" }, { type: "uint32" }], l.data);
  return { leafType, originNetwork, originToken, destinationNetwork, destinationAddress, amount: amount.toString(), metadata, depositCount };
}).sort((a, b) => a.depositCount - b.depositCount);
exits.forEach((e, i) => { if (e.depositCount !== countA + i) throw new Error(`gap at ${countA + i}`); });
const leaves = exits.map((e) => leafValue(e));
t.decodeMs = performance.now() - t0;

t0 = performance.now();
const tree = new ExitTree(branchA, countA, leaves);
const root = bytesToHex(tree.root());
t.treeMs = performance.now() - t0;
const appended = appendToFrontier(branchA, countA, leaves);
const finalBranch = (fx.frontier.branch as Hex[]).map(hexToBytes);
const frontierMatches = appended.count === fx.frontier.count && appended.branch.every((b, h) => !(Math.floor(appended.count / 2 ** h) & 1) || bytesToHex(b) === bytesToHex(finalBranch[h]!));

// Anchor for the pre-certificate root: Ethereum's state one block before the certificate settled, read in one
// archive eth_call through Multicall3 (every rollup's local exit root plus the exit-root pair).
const mcAbi = parseAbi(["function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[])"]);
const enc = (fn: string, args: unknown[] = []) => encodeFunctionData({ abi: ZKEVM_ABI, functionName: fn as never, args: args as never });
const dec = (fn: string, data: Hex) => decodeFunctionResult({ abi: ZKEVM_ABI, functionName: fn as never, data }) as unknown;
const multicall = async (url: string, block: string, calls: { target: string; callData: Hex }[]) =>
  decodeFunctionResult({ abi: mcAbi, functionName: "aggregate3", data: await one<Hex>(url, "eth_call", [{ to: MULTICALL, data: encodeFunctionData({ abi: mcAbi, functionName: "aggregate3", args: [calls.map((c) => ({ target: c.target as Hex, allowFailure: false, callData: c.callData }))] }) }, block]) }).map((r) => r.returnData);
const pastBlock = hex(BEFORE_CERTIFICATE);
const count = Number(dec("rollupCount", (await multicall(L1_ARCHIVE, pastBlock, [{ target: ZKEVM.rollupManager, callData: enc("rollupCount") }]))[0]!));
const past = await multicall(L1_ARCHIVE, pastBlock, [
  ...Array.from({ length: count }, (_, i) => ({ target: ZKEVM.rollupManager, callData: enc("rollupIDToRollupDataV2Deserialized", [i + 1]) })),
  { target: ZKEVM.globalExitRootManager, callData: enc("lastMainnetExitRoot") }, { target: ZKEVM.globalExitRootManager, callData: enc("lastRollupExitRoot") },
]);
const lers = past.slice(0, count).map((d) => hexToBytes((dec("rollupIDToRollupDataV2Deserialized", d) as Hex[])[4]!));
const mer = (dec("lastMainnetExitRoot", past[count]!) as Hex).toLowerCase() as Hex;
const rerOnChain = (dec("lastRollupExitRoot", past[count + 1]!) as Hex).toLowerCase();
const rollup = rollupTreeProof(lers, 0);
const rer = bytesToHex(rollup.root);
const ger = bytesToHex(keccak256(concat(hexToBytes(mer), hexToBytes(rer))));
const latest = async (to: string, data: Hex, from?: string) => one<Hex>(L1_RPC, "eth_call", [{ to, data, ...(from ? { from } : {}) }, "latest"]);
const gerKnownToday = BigInt(await latest(ZKEVM.globalExitRootManager, encodeFunctionData({ abi: ZKEVM_ABI, functionName: "globalExitRootMap", args: [ger as Hex] }))) !== 0n;

// Claimed status of every exit bound for Ethereum, 500 per Multicall3 call.
const toL1 = exits.filter((e) => e.destinationNetwork === 0);
const claimedFlags: boolean[] = [];
for (let i = 0; i < toL1.length; i += 500) {
  const mc = await latest(MULTICALL, encodeFunctionData({ abi: mcAbi, functionName: "aggregate3", args: [toL1.slice(i, i + 500).map((e) => ({ target: BRIDGE as Hex, allowFailure: false, callData: encodeFunctionData({ abi: ZKEVM_ABI, functionName: "isClaimed", args: [e.depositCount, 1] }) }))] }));
  claimedFlags.push(...decodeFunctionResult({ abi: mcAbi, functionName: "aggregate3", data: mc }).map((r) => BigInt(r.returnData) !== 0n));
}
const unclaimed = toL1.filter((_, i) => !claimedFlags[i]);
const unclaimedAssets = unclaimed.filter((e) => e.leafType === 0);

let simulation: unknown = "no unclaimed asset exit in the slice";
const sample = unclaimedAssets.find((e) => e.originNetwork === 0 && /^0x0{40}$/i.test(e.originToken)) ?? unclaimedAssets[0];
if (sample) {
  const proof = tree.proof(sample.depositCount);
  const data = encodeFunctionData({ abi: ZKEVM_ABI, functionName: "claimAsset", args: [proof as never, rollup.proof as never, BigInt(sample.depositCount), mer, rer as Hex, sample.originNetwork, sample.originToken, 0, sample.destinationAddress, BigInt(sample.amount), sample.metadata] });
  let result: string;
  try { result = `ok (${await latest(BRIDGE, data, sample.destinationAddress)})`; } catch (e) { result = `reverted: ${(e as Error).message.slice(0, 160)}`; }
  simulation = { depositCount: sample.depositCount, destination: sample.destinationAddress, amount: sample.amount, originToken: sample.originToken,
    leafReachesPreCertificateRoot: bytesToHex(smtRoot(leafValue(sample), proof, sample.depositCount)) === PRE_CERT_ROOT, ethCallFromDestination: result };
}

const out = {
  what: "pre-certificate exits rebuilt from the L2 frontier at block A plus BridgeEvent logs, checked against Ethereum",
  evidence: "benchmarked", l2Rpc: L2_RPC, l1ArchiveRpc: L1_ARCHIVE,
  range: { fromBlock: A + 1, toBlock: FINAL_L2_BLOCK, blocks: SPAN, logRequests: Math.ceil(SPAN / 10_000) },
  frontierAtA: { depositCount: countA, rootFromFrontier: bytesToHex(frontierRoot(branchA, countA)) },
  events: exits.length, depositCounts: [countA, countA + exits.length - 1],
  rebuiltRoot: root, ethereumPreCertificateRoot: PRE_CERT_ROOT, rootMatches: root === PRE_CERT_ROOT, finalFrontierMatches: frontierMatches,
  anchor: { l1Block: BEFORE_CERTIFICATE, zkevmLeafIsPreCertificateRoot: bytesToHex(lers[0]!) === PRE_CERT_ROOT, rebuiltRollupExitRoot: rer, matchesOnChain: rer === rerOnChain, mainnetExitRoot: mer, globalExitRoot: ger, gerKnownToday },
  slice: { toEthereum: toL1.length, claimed: claimedFlags.filter(Boolean).length, unclaimed: unclaimed.length, unclaimedAssets: unclaimedAssets.length, unclaimedMessages: unclaimed.length - unclaimedAssets.length },
  unclaimedAssetExits: unclaimedAssets.map((e) => ({ depositCount: e.depositCount, destination: e.destinationAddress, originNetwork: e.originNetwork, originToken: e.originToken, amount: e.amount })),
  simulation, timingsMs: Object.fromEntries(Object.entries(t).map(([k, v]) => [k, Math.round(v)])), ledger,
};
console.log(JSON.stringify({ ...out, unclaimedAssetExits: `${unclaimedAssets.length} entries` }, null, 1));
console.log("saved", save(process.env.OUT ?? "history-slice", out));
