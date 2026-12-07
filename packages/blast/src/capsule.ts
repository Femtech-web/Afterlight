// Personal recovery capsule (afterlight-capsule/1) for one Blast account: everything needed to claim, checkable against
// Ethereum alone, so it still works if X Layer, TapeOut and every Afterlight copy are unreachable. It holds no secret:
// the account, amounts and redeemers are already public in Blast's published data.
import { bytesToHex, hexToBytes, rootFromProof } from "@afterlight/core";
import { blastLeaf } from "./leaf.ts";
import { assertKnownBlastExit, treeIndexOf } from "./contracts.ts";
import { BLAST_TREES } from "./roots.ts";

export const CAPSULE_FORMAT = "afterlight-capsule/1";

export interface BlastCapsule {
  format: typeof CAPSULE_FORMAT;
  adapter: "blast-exit-v1";
  chainId: 1;
  contract: `0x${string}`;
  account: `0x${string}`;
  ethWei: string;
  daiWei: string;
  redeemers: `0x${string}`[];
  proof: `0x${string}`[];
  root: `0x${string}`;
  from: { manifestSha256: `0x${string}`; segment: string; segmentSha256: `0x${string}` };
}

// Checks that need nothing but this file and the constants compiled into Afterlight: the contract is one of Blast's
// two BlastExit contracts, the account sits in the tree the root belongs to, the root is one of Blast's 65, and the
// proof leads from the recomputed leaf to it. Ethereum then decides (roots(), claimed(), and the claim itself).
export function checkBlastCapsule(c: BlastCapsule): { tree: number; setId: string } {
  if (c.format !== CAPSULE_FORMAT || c.adapter !== "blast-exit-v1" || c.chainId !== 1) throw new Error("not a Blast recovery capsule");
  assertKnownBlastExit(c.contract);
  const set = Object.entries(BLAST_TREES).find(([, s]) => s.contract === c.contract.toLowerCase());
  if (!set) throw new Error("unknown claim set");
  const [setId, s] = set;
  const tree = treeIndexOf(hexToBytes(c.account), s.partitionBits);
  if (s.trees[tree]?.[0] !== c.root.toLowerCase()) throw new Error(`root is not Blast's root for tree ${tree}`);
  const leaf = blastLeaf({ user: hexToBytes(c.account), eth: BigInt(c.ethWei), usd: BigInt(c.daiWei), redeemers: c.redeemers.map(hexToBytes) });
  if (bytesToHex(rootFromProof(leaf, c.proof.map(hexToBytes))) !== c.root.toLowerCase()) throw new Error("proof does not lead to the root");
  return { tree, setId };
}
