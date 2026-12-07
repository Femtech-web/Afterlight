// Checks a claim transaction from its fields alone, before anyone signs it, with no network: it must be a zero-value
// call on Ethereum (chain 1) to one of Blast's BlastExit contracts, calling `claim` with exactly the canonical
// encoding, and its leaf and proof must reach Blast's own root for the account's tree. With `from`, the sender must be
// the account or one of the redeemers in that proven leaf. Anything a wallet, extension or page changed is refused.
import { decodeFunctionData, encodeFunctionData, type Hex } from "viem";
import { bytesToHex, hexToBytes, rootFromProof } from "@afterlight/core";
import { BLAST_EXIT_ABI, treeIndexOf } from "./contracts.ts";
import { blastLeafOf } from "./leaf.ts";
import { BLAST_TREES } from "./roots.ts";

export interface ClaimTxResult {
  ok: boolean;
  problems: string[];
  claim?: { contract: string; claimSet: string; tree: number; account: string; ethWei: string; daiWei: string; redeemers: string[]; root: string };
}

export function checkClaimTx(tx: { chainId: number | string | bigint; to: string; value: number | string | bigint; data: string }, from?: string): ClaimTxResult {
  const problems: string[] = [];
  if (BigInt(tx.chainId) !== 1n) problems.push(`chain ${BigInt(tx.chainId)} is not Ethereum mainnet (1)`);
  if (BigInt(tx.value) !== 0n) problems.push(`value is ${BigInt(tx.value)} wei; a claim sends none`);
  const set = Object.entries(BLAST_TREES).find(([, s]) => s.contract === tx.to.toLowerCase());
  if (!set) problems.push(`destination ${tx.to} is not one of Blast's BlastExit contracts`);
  let args: readonly [Hex, bigint, bigint, readonly Hex[], readonly Hex[], Hex];
  try {
    const d = decodeFunctionData({ abi: BLAST_EXIT_ABI, data: tx.data as Hex });
    if (d.functionName !== "claim") return { ok: false, problems: [...problems, `calls ${d.functionName}, not claim`] };
    args = d.args as typeof args;
  } catch {
    return { ok: false, problems: [...problems, "the data is not a BlastExit call"] };
  }
  const [account, eth, dai, redeemers, proof, root] = args;
  if (encodeFunctionData({ abi: BLAST_EXIT_ABI, functionName: "claim", args }).toLowerCase() !== tx.data.toLowerCase()) problems.push("the data is not the canonical encoding (extra or altered bytes)");
  let tree = -1;
  if (set) {
    tree = treeIndexOf(hexToBytes(account), set[1].partitionBits);
    const known = set[1].trees[tree]?.[0];
    if (known?.toLowerCase() !== root.toLowerCase()) problems.push(`root ${root} is not Blast's root for this account's tree (${tree})`);
  }
  const leaf = blastLeafOf({ account: hexToBytes(account), a: eth, b: dai, list: redeemers.map(hexToBytes) });
  if (bytesToHex(rootFromProof(leaf, proof.map(hexToBytes))).toLowerCase() !== root.toLowerCase()) problems.push("the account, amounts or redeemers do not match the proof (it does not reach the root)");
  if (from && ![account, ...redeemers].some((a) => a.toLowerCase() === from.toLowerCase())) problems.push(`sender ${from} is not the account or one of its approved redeemers`);
  return {
    ok: problems.length === 0, problems,
    claim: { contract: tx.to.toLowerCase(), claimSet: set?.[0] ?? "unknown", tree, account: account.toLowerCase(), ethWei: eth.toString(), daiWei: dai.toString(), redeemers: redeemers.map((r) => r.toLowerCase()), root: root.toLowerCase() },
  };
}
