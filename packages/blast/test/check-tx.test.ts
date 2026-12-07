import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { encodeFunctionData, type Hex } from "viem";
import { BLAST_EXIT_ABI, BLAST_TREES, checkClaimTx, type BlastCapsule } from "@afterlight/blast";

const c = JSON.parse(readFileSync(new URL("./fixtures/capsule-safe.json", import.meta.url), "utf8")) as BlastCapsule;
const data = (over: Partial<{ eth: bigint; dai: bigint; redeemers: Hex[]; root: Hex }> = {}) => encodeFunctionData({
  abi: BLAST_EXIT_ABI, functionName: "claim",
  args: [c.account, over.eth ?? BigInt(c.ethWei), over.dai ?? BigInt(c.daiWei), over.redeemers ?? c.redeemers, c.proof, over.root ?? c.root],
});
const tx = { chainId: 1, to: c.contract, value: 0, data: data() };
const fails = (t: Parameters<typeof checkClaimTx>[0], why: RegExp, from?: string) => {
  const r = checkClaimTx(t, from);
  assert.equal(r.ok, false);
  assert.ok(r.problems.some((p) => why.test(p)), `${r.problems.join("; ")} does not mention ${why}`);
};

test("the genuine claim passes, from the account and from an approved redeemer", () => {
  assert.equal(checkClaimTx(tx).ok, true);
  assert.equal(checkClaimTx(tx, c.account).ok, true);
  assert.equal(checkClaimTx(tx, c.redeemers[0]).ok, true);
});

test("every unauthorized change is refused, for its own reason", () => {
  fails({ ...tx, to: "0x000000000000000000000000000000000000dEaD" }, /not one of Blast's BlastExit/);
  fails({ ...tx, value: 1 }, /value is 1 wei/);
  fails({ ...tx, chainId: 10 }, /not Ethereum mainnet/);
  fails({ ...tx, data: data({ eth: BigInt(c.ethWei) + 1n }) }, /do not match the proof/);
  fails({ ...tx, data: data({ redeemers: [...c.redeemers, "0x000000000000000000000000000000000000bEEF"] }) }, /do not match the proof/);
  const other = Object.values(BLAST_TREES).flatMap((s) => s.trees.map((t) => t[0])).find((r) => r !== c.root.toLowerCase())! as Hex;
  fails({ ...tx, data: data({ root: other }) }, /not Blast's root for this account's tree/);
  fails({ ...tx, data: `${tx.data}00` }, /not the canonical encoding/);
  fails({ ...tx, data: encodeFunctionData({ abi: BLAST_EXIT_ABI, functionName: "claimed", args: [c.account] }) }, /calls claimed, not claim/);
  fails(tx, /not the account or one of its approved redeemers/, "0x000000000000000000000000000000000000bEEF");
});
