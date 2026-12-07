import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkBlastCapsule, type BlastCapsule } from "@afterlight/blast";

// A real capsule (a Safe with three owner redeemers), saved by `afterlight lookup --capsule`.
const real = JSON.parse(readFileSync(new URL("./fixtures/capsule-safe.json", import.meta.url), "utf8")) as BlastCapsule;
const tweak = (f: (c: BlastCapsule) => void) => { const c = structuredClone(real); f(c); return c; };

test("a genuine capsule checks offline", () => {
  assert.deepEqual(checkBlastCapsule(real), { tree: 0, setId: "blast-balances" });
});

test("tampered capsules are refused before Ethereum is asked", () => {
  assert.throws(() => checkBlastCapsule(tweak((c) => { c.ethWei = (BigInt(c.ethWei) + 1n).toString(); })), /proof does not lead/);
  assert.throws(() => checkBlastCapsule(tweak((c) => { c.redeemers = [...c.redeemers].reverse(); })), /proof does not lead/);
  assert.throws(() => checkBlastCapsule(tweak((c) => { c.redeemers.push("0x000000000000000000000000000000000000dead"); })), /proof does not lead/);
  assert.throws(() => checkBlastCapsule(tweak((c) => { c.proof[0] = `0x${"00".repeat(32)}`; })), /proof does not lead/);
  assert.throws(() => checkBlastCapsule(tweak((c) => { c.root = `0x${"ab".repeat(32)}`; })), /not Blast's root/);
  assert.throws(() => checkBlastCapsule(tweak((c) => { c.account = "0xff7fee34d1095c8b6be44a9030bf6305ea366848"; })), /not Blast's root/);
  assert.throws(() => checkBlastCapsule(tweak((c) => { c.contract = "0x000000000000000000000000000000000000dEaD"; })), /BlastExit|unknown/);
  assert.throws(() => checkBlastCapsule(tweak((c) => { (c as { chainId: number }).chainId = 10; })), /not a Blast recovery capsule/);
});
