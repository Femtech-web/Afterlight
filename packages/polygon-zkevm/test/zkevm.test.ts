import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { decodeFunctionData, encodeAbiParameters, encodeFunctionResult, type Hex } from "viem";
import { bytesToHex, hexToBytes, keccak256, uint256 } from "@afterlight/core";
import {
  ExitTree, ZKEVM, ZKEVM_ABI, appendToFrontier, buildClaim, certificateExits, checkAgainst, exitLeaf, frontierRoot, leafValue, proofNodes,
  rollupTreeProof, smtRoot, type EoaBalances, type PreservedClaim,
} from "@afterlight/polygon-zkevm";

const fx = JSON.parse(readFileSync(new URL("./fixtures/mainnet-sample.json", import.meta.url), "utf8"));
const LER = fx.localExitRoot as Hex;
const leaves = (n: number, salt = 0) => Array.from({ length: n }, (_, i) => keccak256(uint256(BigInt(i + 1 + salt * 1000))));
const emptyBranch = () => Array.from({ length: 32 }, () => new Uint8Array(32));
const claim = (dc: number) => fx.claims.find((c: { deposit_count: number }) => c.deposit_count === dc);
const fromClaimer = (c: Record<string, any>) => ({ leafType: c.leaf_type, originNetwork: c.origin_network, originToken: c.origin_token_address, destinationNetwork: c.destination_network, destinationAddress: c.destination_address, amount: String(c.amount), metadata: c.metadata || "0x" });

test("the exit tree matches an independent full-tree build, root and every proof", () => {
  const ls = leaves(37);
  const t = new ExitTree(emptyBranch(), 0, ls);
  for (let i = 0; i < ls.length; i++) {
    const ref = rollupTreeProof(ls, i);
    assert.equal(bytesToHex(t.root()), bytesToHex(ref.root));
    assert.deepEqual(t.proof(i), ref.proof);
    assert.equal(bytesToHex(smtRoot(ls[i]!, t.proof(i), i)), bytesToHex(ref.root));
  }
});

test("a tree started from the frontier at any count gives the same root and proofs as the full tree", () => {
  const ls = leaves(37);
  const full = new ExitTree(emptyBranch(), 0, ls);
  for (const c of [0, 1, 5, 16, 23, 32, 36, 37]) {
    const { branch, count } = appendToFrontier(emptyBranch(), 0, ls.slice(0, c));
    assert.equal(count, c);
    assert.equal(bytesToHex(frontierRoot(branch, c)), bytesToHex(new ExitTree(emptyBranch(), 0, ls.slice(0, c)).root()));
    const t = new ExitTree(branch, c, ls.slice(c));
    assert.equal(bytesToHex(t.root()), bytesToHex(full.root()));
    for (let i = c; i < ls.length; i++) assert.deepEqual(t.proof(i), full.proof(i));
    if (c > 0) assert.throws(() => t.proof(c - 1), /not in the appended range/);
  }
});

test("mainnet: the L2 bridge frontier at the final block reproduces the root Ethereum recorded before the certificate", () => {
  const branch = (fx.frontier.branch as Hex[]).map(hexToBytes);
  assert.equal(bytesToHex(frontierRoot(branch, fx.frontier.count)), fx.frontier.l1PrevLocalExitRoot);
});

test("mainnet: certificate leaves rebuilt with the certificate rules reach Ethereum's local exit root", () => {
  const md = (n: string, s: string, d: number) => encodeAbiParameters([{ type: "string" }, { type: "string" }, { type: "uint8" }], [n, s, d]);
  const w = fx.tokens.wrapped as Record<string, Hex>;
  const metadata = new Map<string, Hex>([
    [w["0xdAC17F958D2ee523a2206206994597C13D831ec7"]!, md("Tether USD", "USDT", 6)],
    [w["0x455e53CBB86018Ac2B8092FdCd39d8444aFFC3F6"]!, md("Polygon Ecosystem Token", "POL", 18)],
    [w["0x6B175474E89094C44Da98b954EedeAC495271d0F"]!, md("Dai Stablecoin", "DAI", 18)],
    [w["0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599"]!, md("Wrapped BTC", "WBTC", 8)],
  ]);
  const listing = (fx.bridges0x31c7 as { origin_token_address: Hex; amount: string; deposit_count: number }[]);
  const bal = (o: string) => BigInt(listing.find((b) => b.origin_token_address === o && b.deposit_count < 900_000)!.amount);
  const a = "0x31C798AC8159568D44c7F0C8678bF6FDC4cAF57C" as Hex;
  const eoa: EoaBalances = { address: a, eth: bal("0x0000000000000000000000000000000000000000"),
    tokens: Object.entries(w).reverse().map(([origin, wrapped]) => ({ wrapped, originNetwork: 0, originToken: origin as Hex, amount: bal(origin) })) };
  const zero: EoaBalances = { address: "0x0000000000000000000000000000000000000001", eth: 0n, tokens: [] };
  const exits = certificateExits([eoa, zero], [{ address: a, amount: 27246732139798733n, originNetwork: 0, originToken: "0x0000000000000000000000000000000000000000" }], metadata);
  assert.deepEqual(exits.map((e) => e.originToken.slice(0, 6)), ["0x0000", "0xdAC1", "0x455e", "0x6B17", "0x2260", "0x0000"]);
  const at = (i: number) => exitLeaf(exits[i]!);
  assert.equal(bytesToHex(smtRoot(at(0), claim(242422).smt_proof_local_exit_root, 242422)), LER);
  assert.equal(bytesToHex(at(1)), claim(242422).smt_proof_local_exit_root[0]);
  assert.equal(bytesToHex(smtRoot(at(2), claim(242424).smt_proof_local_exit_root, 242424)), LER);
  assert.equal(bytesToHex(at(3)), claim(242424).smt_proof_local_exit_root[0]);
  assert.equal(bytesToHex(smtRoot(at(5), claim(990351).smt_proof_local_exit_root, 990351)), LER);
  assert.throws(() => certificateExits([eoa], [], new Map()), /no metadata/);
});

test("proof nodes are checkpoints: overlapping proofs agree, and a rebuilt tree is checked against them", () => {
  const n22 = proofNodes(leafValue(fromClaimer(claim(242422))), claim(242422).smt_proof_local_exit_root, 242422);
  const n24 = proofNodes(leafValue(fromClaimer(claim(242424))), claim(242424).smt_proof_local_exit_root, 242424);
  const shared = [...n22.keys()].filter((k) => n24.has(k));
  assert.ok(shared.length > 30);
  for (const k of shared) assert.equal(n22.get(k), n24.get(k));
  assert.equal(n22.get("32/0"), LER);

  const ls = leaves(40);
  const truth = new ExitTree(emptyBranch(), 0, ls);
  const cps = proofNodes(ls[13]!, truth.proof(13), 13);
  const { branch } = appendToFrontier(emptyBranch(), 0, ls.slice(0, 8));
  const good = checkAgainst(new ExitTree(branch, 8, ls.slice(8)), cps);
  assert.ok(good.checked > 30);
  assert.deepEqual(good.mismatches, []);
  const bad = ls.slice(8); bad[20] = leaves(1, 9)[0]!;
  const r = checkAgainst(new ExitTree(branch, 8, bad), cps);
  assert.ok(r.mismatches.includes("32/0") && !r.mismatches.includes("3/1"));
});

// Ethereum reads for buildClaim, answered from a table keyed by function name.
function fakeEthereum(currentLer: Hex, known: Set<string>): (to: string, data: Hex) => Promise<Hex> {
  const rollup = rollupTreeProof([hexToBytes(currentLer)], 0);
  return async (_to, data) => {
    const { functionName, args } = decodeFunctionData({ abi: ZKEVM_ABI, data });
    const r = (result: unknown) => encodeFunctionResult({ abi: ZKEVM_ABI, functionName: functionName as never, result: result as never });
    switch (functionName) {
      case "rollupCount": return r(1);
      case "rollupIDToRollupDataV2Deserialized": return r([ZKEVM.bridge, 1101n, ZKEVM.bridge, 0n, currentLer, 0n, 0n, 0n, 14n, 2, currentLer, currentLer]);
      case "lastRollupExitRoot": return r(bytesToHex(rollup.root));
      case "lastMainnetExitRoot": return r(`0x${"11".repeat(32)}`);
      case "globalExitRootMap": return r(known.has((args![0] as string).toLowerCase()) ? 1n : 0n);
      case "isClaimed": return r(false);
      default: throw new Error(functionName);
    }
  };
}

test("a capsule claims against Ethereum's current root, and after a later certificate against its preserved anchor", async () => {
  const c = claim(242422);
  const p: PreservedClaim = { format: "afterlight-zkevm-claim/1", ...fromClaimer(c), depositCount: 242422, localProof: c.smt_proof_local_exit_root, localExitRoot: LER,
    preservedAt: "2026-12-07T00:00:00Z", source: "fixture", anchor: { mainnetExitRoot: c.mainnet_exit_root, rollupExitRoot: c.rollup_exit_root, rollupProof: c.smt_proof_rollup_exit_root } } as PreservedClaim;
  const gerOf = (m: Hex, r: Hex) => bytesToHex(keccak256(new Uint8Array([...hexToBytes(m), ...hexToBytes(r)])));
  const currentGer = gerOf(`0x${"11".repeat(32)}`, bytesToHex(rollupTreeProof([hexToBytes(LER)], 0).root));
  const now = await buildClaim(p, fakeEthereum(LER, new Set([currentGer])));
  assert.equal(now.anchoredTo, "current");
  assert.ok(now.gerKnown);

  const moved = `0x${"22".repeat(32)}` as Hex;
  const anchoredGer = gerOf(c.mainnet_exit_root, c.rollup_exit_root);
  const later = await buildClaim(p, fakeEthereum(moved, new Set([anchoredGer])));
  assert.equal(later.anchoredTo, "preserved");
  assert.equal(later.rollupExitRoot, c.rollup_exit_root);
  assert.ok(later.gerKnown);
  const args = decodeFunctionData({ abi: ZKEVM_ABI, data: later.data }).args!;
  assert.deepEqual(args[1], c.smt_proof_rollup_exit_root);

  const forgotten = await buildClaim(p, fakeEthereum(moved, new Set()));
  assert.equal(forgotten.gerKnown, false);
  const tampered = { ...p, anchor: { ...p.anchor!, rollupProof: [...p.anchor!.rollupProof.slice(1), p.anchor!.rollupProof[0]!] } };
  await assert.rejects(buildClaim(tampered, fakeEthereum(moved, new Set([anchoredGer]))), /neither/);
  const { anchor: _drop, ...old } = p;
  await assert.rejects(buildClaim(old as PreservedClaim, fakeEthereum(moved, new Set([anchoredGer]))), /neither/);
});
