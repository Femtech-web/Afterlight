// Polygon zkEVM (sunset 2026-07-03): preserve an exit's data while Polygon's claimer API exists, then rebuild and
// check the claim later from Ethereum alone. Claims pay the destination address committed in the leaf, whoever sends.
import { decodeFunctionResult, encodeFunctionData, parseAbi, type Hex } from "viem";
import { bytesToHex, concat, hexToBytes, keccak256, uint256 } from "@afterlight/core";

export const ZKEVM = {
  bridge: "0x2a3DD3EB832aF982ec71669E178424b10Dca2EDe",
  rollupManager: "0x5132A183E9F3CB7C848b0AAC5Ae0c4f0491B7aB2",
  globalExitRootManager: "0x580bda1e7A0CFAe92Fa7F6c20A3794F169CE3CFb",
  rollupId: 1,
  claimerApi: "https://zkevm-claims.polygon.technology/claimer/v1",
} as const;

export const ZKEVM_ABI = parseAbi([
  "function rollupCount() view returns (uint32)",
  "function rollupIDToRollupDataV2Deserialized(uint32) view returns (address rollupContract, uint64 chainID, address verifier, uint64 forkID, bytes32 lastLocalExitRoot, uint64 lastBatchSequenced, uint64 lastVerifiedBatch, uint64 lastVerifiedBatchBeforeUpgrade, uint64 rollupTypeID, uint8 rollupVerifierType, bytes32 lastPessimisticRoot, bytes32 programVKey)",
  "function globalExitRootMap(bytes32) view returns (uint256)",
  "function lastMainnetExitRoot() view returns (bytes32)",
  "function lastRollupExitRoot() view returns (bytes32)",
  "function isClaimed(uint32 leafIndex, uint32 sourceBridgeNetwork) view returns (bool)",
  "function claimAsset(bytes32[32] smtProofLocalExitRoot, bytes32[32] smtProofRollupExitRoot, uint256 globalIndex, bytes32 mainnetExitRoot, bytes32 rollupExitRoot, uint32 originNetwork, address originTokenAddress, uint32 destinationNetwork, address destinationAddress, uint256 amount, bytes metadata)",
  "function claimMessage(bytes32[32] smtProofLocalExitRoot, bytes32[32] smtProofRollupExitRoot, uint256 globalIndex, bytes32 mainnetExitRoot, bytes32 rollupExitRoot, uint32 originNetwork, address originAddress, uint32 destinationNetwork, address destinationAddress, uint256 amount, bytes metadata)",
  "error InvalidSmtProof()",
  "error AlreadyClaimed()",
  "error GlobalExitRootInvalid()",
]);

export interface PreservedClaim {
  format: "afterlight-zkevm-claim/1";
  leafType: number;
  originNetwork: number;
  originToken: Hex;
  destinationNetwork: number;
  destinationAddress: Hex;
  amount: string;
  metadata: Hex;
  depositCount: number;
  localProof: Hex[];
  localExitRoot: Hex;
  preservedAt: string;
  source: string;
}

export type EthCall = (to: string, data: Hex, from?: string) => Promise<Hex>;

const ZERO: Uint8Array = new Uint8Array(32);

export function leafValue(c: Pick<PreservedClaim, "leafType" | "originNetwork" | "originToken" | "destinationNetwork" | "destinationAddress" | "amount" | "metadata">): Uint8Array {
  const u32 = (n: number) => Uint8Array.of(n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
  return keccak256(concat(Uint8Array.of(c.leafType), u32(c.originNetwork), hexToBytes(c.originToken), u32(c.destinationNetwork), hexToBytes(c.destinationAddress), uint256(BigInt(c.amount)), keccak256(hexToBytes(c.metadata))));
}

// Sparse Merkle root of depth 32 (Agglayer exit trees): bit h of the index says whether the node is the right child.
export function smtRoot(leaf: Uint8Array, proof: Hex[], index: number): Uint8Array {
  let node = leaf;
  for (let h = 0; h < 32; h++) {
    const sib = hexToBytes(proof[h]!);
    node = (index >>> h) & 1 ? keccak256(concat(sib, node)) : keccak256(concat(node, sib));
  }
  return node;
}

function zeroHashes(): Uint8Array[] {
  const z: Uint8Array[] = [ZERO];
  for (let i = 0; i < 32; i++) z.push(keccak256(concat(z[i]!, z[i]!)));
  return z;
}

// Rollup exit tree: leaf i is rollup (i + 1)'s last local exit root, read from Ethereum.
export function rollupTreeProof(leaves: Uint8Array[], index: number): { root: Uint8Array; proof: Hex[] } {
  const Z = zeroHashes();
  let level = leaves.slice();
  const proof: Hex[] = [];
  let idx = index;
  for (let h = 0; h < 32; h++) {
    const s = idx ^ 1;
    proof.push(bytesToHex(s < level.length ? level[s]! : Z[h]!));
    const next: Uint8Array[] = [];
    for (let j = 0; j < Math.max(level.length, 1); j += 2) next.push(keccak256(concat(level[j] ?? Z[h]!, level[j + 1] ?? Z[h]!)));
    level = next;
    idx >>>= 1;
  }
  return { root: level[0]!, proof };
}

async function read<T>(call: EthCall, to: string, fn: string, args: unknown[] = []): Promise<T> {
  const data = encodeFunctionData({ abi: ZKEVM_ABI, functionName: fn as never, args: args as never });
  return decodeFunctionResult({ abi: ZKEVM_ABI, functionName: fn as never, data: await call(to, data) }) as T;
}

export async function zkevmLocalExitRoot(call: EthCall): Promise<Hex> {
  const d = await read<readonly unknown[]>(call, ZKEVM.rollupManager, "rollupIDToRollupDataV2Deserialized", [ZKEVM.rollupId]);
  return (d[4] as Hex).toLowerCase() as Hex;
}

// Fetch every asset exit for `address` from Polygon's claimer API (only while it exists) and keep only exits whose
// leaf and local proof reach the local exit root Ethereum recorded for Polygon zkEVM.
export async function preserve(address: Hex, call: EthCall, fetchImpl: typeof fetch = fetch): Promise<PreservedClaim[]> {
  const ler = await zkevmLocalExitRoot(call);
  const bridges = (await (await fetchImpl(`${ZKEVM.claimerApi}/bridges?dest_address=${address}`)).json()) as { bridges?: { deposit_count: number; leaf_type: number }[] };
  const out: PreservedClaim[] = [];
  for (const b of bridges.bridges ?? []) {
    const r = await fetchImpl(`${ZKEVM.claimerApi}/claim-params?dest_address=${address}&deposit_count=${b.deposit_count}`);
    if (!r.ok) continue;
    const { claims } = (await r.json()) as { claims: Record<string, any>[] };
    for (const c of claims) {
      const p: PreservedClaim = {
        format: "afterlight-zkevm-claim/1", leafType: c.leaf_type, originNetwork: c.origin_network, originToken: c.origin_token_address,
        destinationNetwork: c.destination_network, destinationAddress: c.destination_address, amount: String(c.amount), metadata: c.metadata || "0x",
        depositCount: c.deposit_count, localProof: c.smt_proof_local_exit_root, localExitRoot: ler,
        preservedAt: new Date().toISOString(), source: `${ZKEVM.claimerApi}/claim-params`,
      };
      if (bytesToHex(smtRoot(leafValue(p), p.localProof, p.depositCount)) !== ler) throw new Error(`exit ${p.depositCount}: proof does not reach Ethereum's local exit root`);
      out.push(p);
    }
  }
  return out;
}

export interface BuiltClaim {
  claimed: boolean;
  localExitRootOnEthereum: Hex;
  rollupExitRoot: Hex;
  mainnetExitRoot: Hex;
  gerKnown: boolean;
  data: Hex;
  to: Hex;
}

// Everything except the preserved leaf comes from Ethereum: the rollup exit tree, the exit roots and the GER check.
export async function buildClaim(p: PreservedClaim, call: EthCall): Promise<BuiltClaim> {
  const ler = await zkevmLocalExitRoot(call);
  if (bytesToHex(smtRoot(leafValue(p), p.localProof, p.depositCount)) !== ler) throw new Error("preserved exit does not reach Ethereum's current local exit root for zkEVM");
  const count = await read<number>(call, ZKEVM.rollupManager, "rollupCount");
  const leaves: Uint8Array[] = [];
  for (let id = 1; id <= count; id++) leaves.push(hexToBytes(((await read<readonly unknown[]>(call, ZKEVM.rollupManager, "rollupIDToRollupDataV2Deserialized", [id]))[4]) as Hex));
  const { root, proof } = rollupTreeProof(leaves, ZKEVM.rollupId - 1);
  const rer = bytesToHex(root);
  const onchainRer = (await read<Hex>(call, ZKEVM.globalExitRootManager, "lastRollupExitRoot")).toLowerCase();
  if (rer !== onchainRer) throw new Error(`rebuilt rollup exit root ${rer} differs from Ethereum's ${onchainRer}`);
  const mer = (await read<Hex>(call, ZKEVM.globalExitRootManager, "lastMainnetExitRoot")).toLowerCase() as Hex;
  const ger = bytesToHex(keccak256(concat(hexToBytes(mer), hexToBytes(rer))));
  const gerKnown = (await read<bigint>(call, ZKEVM.globalExitRootManager, "globalExitRootMap", [ger])) !== 0n;
  const claimed = await read<boolean>(call, ZKEVM.bridge, "isClaimed", [p.depositCount, ZKEVM.rollupId]);
  const fn = p.leafType === 0 ? "claimAsset" : "claimMessage";
  const data = encodeFunctionData({
    abi: ZKEVM_ABI, functionName: fn,
    args: [p.localProof as never, proof as never, BigInt(p.depositCount), mer, rer as Hex, p.originNetwork, p.originToken, p.destinationNetwork, p.destinationAddress, BigInt(p.amount), p.metadata],
  });
  return { claimed, localExitRootOnEthereum: ler, rollupExitRoot: rer as Hex, mainnetExitRoot: mer, gerKnown, data, to: ZKEVM.bridge };
}
