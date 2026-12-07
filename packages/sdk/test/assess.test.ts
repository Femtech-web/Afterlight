import { test } from "node:test";
import assert from "node:assert/strict";
import { assess, discover, recover, type Entitlement, type EthReader, type Hex, type RecoveryAdapter } from "@afterlight/sdk";

const PAYOUT = "0x00000000000000000000000000000000000000aa" as Hex;
const OWNER = "0x00000000000000000000000000000000000000b0" as Hex;
const e: Entitlement = { adapter: "test", chainId: 1, contract: PAYOUT, account: OWNER, assets: [{ symbol: "ETH", amount: 1n }], senders: [OWNER], payout: "sender", claim: {} };
const calls: [Hex, Hex, Hex?][] = [];
const eth = (chainId = 1, code: Hex = "0x60"): EthReader => ({ chainId: async () => chainId, call: async (to, data, from) => { calls.push([to, data, from]); return "0x"; }, getCode: async () => code });
const adapter = (over: Partial<RecoveryAdapter<null>> = {}): RecoveryAdapter<null> => ({
  id: "test", contracts: [{ chainId: 1, address: PAYOUT }], find: async () => [e], status: async () => ({ claimed: false, claimable: true }),
  transaction: async () => ({ chainId: 1, to: PAYOUT, value: 0n, data: "0x1234" }), toCapsule: (x) => x, fromCapsule: () => e, ...over,
});

test("a well-behaved adapter is simulated from the actual sender", async () => {
  calls.length = 0;
  const a = await assess(adapter(), e, eth());
  assert.deepEqual(a.simulation, { ok: true });
  assert.deepEqual(calls, [[PAYOUT, "0x1234", OWNER]]);
});

test("a transaction to anything but the payout contract, with value, or on another chain is refused", async () => {
  await assert.rejects(assess(adapter({ transaction: async () => ({ chainId: 1, to: "0x00000000000000000000000000000000000000cc", value: 0n, data: "0x" }) }), e, eth()), /not a zero-value call/);
  await assert.rejects(assess(adapter({ transaction: async () => ({ chainId: 1, to: PAYOUT, value: 1n as unknown as 0n, data: "0x" }) }), e, eth()), /not a zero-value call/);
  await assert.rejects(assess(adapter({ transaction: async () => ({ chainId: 10, to: PAYOUT, value: 0n, data: "0x" }) }), e, eth()), /not a zero-value call/);
  await assert.rejects(assess(adapter(), e, eth(10)), /another chain/);
});

test("an entitlement naming a contract the adapter does not trust, or one with no code, is refused", async () => {
  await assert.rejects(assess(adapter(), { ...e, contract: "0x00000000000000000000000000000000000000cc" }, eth()), /not a payout contract/);
  await assert.rejects(assess(adapter(), { ...e, chainId: 10 }, eth(10)), /not a payout contract/);
  await assert.rejects(assess(adapter(), e, eth(1, "0x")), /no contract code/);
  await assert.rejects(assess(adapter(), e, eth(1, "0xef01000000000000000000000000000000000000dead")), /no contract code/);
});

test("no simulation for a sender the entitlement does not allow, or for a claim that is not claimable", async () => {
  calls.length = 0;
  const stranger = await assess(adapter(), e, eth(), "0x00000000000000000000000000000000000000dd");
  assert.equal(stranger.simulation.ok, false);
  const claimed = await assess(adapter({ status: async () => ({ claimed: true, claimable: false }) }), e, eth());
  assert.deepEqual(claimed.simulation, { ok: false, reason: "already claimed" });
  assert.equal(calls.length, 0);
});

test("recover keeps going when one entitlement is refused", async () => {
  const bad = { ...e, contract: "0x00000000000000000000000000000000000000cc" as Hex };
  const out = await recover(adapter({ find: async () => [bad, e] }), null, OWNER, eth());
  assert.equal(out.length, 2);
  assert.match((out[0] as { refused: string }).refused, /not a payout contract/);
  assert.deepEqual((out[1] as { simulation: unknown }).simulation, { ok: true });
});

test("discover separates snapshot entitlements from live status and keeps going past a failing address", async () => {
  const BAD = "0x00000000000000000000000000000000000000ee" as Hex;
  const a = adapter({ find: async (_, addr) => { if (addr === BAD) throw new Error("tampered segment"); return addr === OWNER ? [e] : []; } });
  const offline = await discover(a, null, [OWNER, OWNER.toUpperCase().replace("0X", "0x") as Hex, BAD]);
  assert.equal(offline.length, 2);
  assert.equal(offline[0]!.found[0]!.role, "account");
  assert.equal(offline[0]!.found[0]!.status, undefined);
  assert.match(offline[1]!.error!, /tampered/);
  const live = await discover(a, null, [OWNER], eth());
  assert.deepEqual(live[0]!.found[0]!.status, { claimed: false, claimable: true });
});
