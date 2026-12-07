import { bytesToHex, keccak256, manifestBytes, sha256Hex, concat, HEADER_BYTES } from "@afterlight/core";
import { type Entitlement, type Hex, assess, openPackage, recover } from "@afterlight/sdk";
import { spawn } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import { createPublicClient, createWalletClient, defineChain, http, parseAbi } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { type DistributorClaim, merkleDistributorAdapter } from "./adapter.ts";
import { claimsCsv, generateClaims, uniswapLayoutRoot } from "./claims.ts";
import { ethReader, folderReader, inflate, mapReader } from "./host.ts";
import { buildPackage } from "./package.ts";

const HERE = dirname(dirname(fileURLToPath(import.meta.url)));
const PORT = 8560;
const RPC = `http://127.0.0.1:${PORT}`;
const CHAIN_ID = Number(process.env.CHAIN_ID ?? 31337);
const SEED = 20261206n;
const N = Number(process.env.CLAIMS ?? 20000);
const PACKAGE_ID = "local-distributor";
// anvil's public development keys; local chain only
const deployer = privateKeyToAccount("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80");
const thirdParty = privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d");

const chain = defineChain({ id: CHAIN_ID, name: "anvil-8560", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const client = createPublicClient({ chain, transport: http(RPC) });
const eth = ethReader(client);
const erc20 = parseAbi(["function balanceOf(address) view returns (uint256)"]);

const checks: { name: string; pass: boolean; detail?: unknown }[] = [];
function check(name: string, pass: boolean, detail?: unknown) {
  checks.push({ name, pass, detail });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}`);
}
const throws = async (f: () => unknown) => {
  try {
    await f();
    return null;
  } catch (e) {
    return (e as Error).message.split("\n")[0]!;
  }
};
const claimOf = (e: Entitlement) => e.claim as DistributorClaim;
const flipBit = (h: Hex) => bytesToHex(Uint8Array.from(Buffer.from(h.slice(2), "hex"), (b, i) => (i === 31 ? b ^ 1 : b)));
const artifact = async (name: string) => JSON.parse(await readFile(join(HERE, "out", `${name}.sol`, `${name}.json`), "utf8")) as { abi: never; bytecode: { object: Hex } };

async function startAnvil() {
  if (!(await throws(() => client.getChainId()))) throw new Error(`something already answers on port ${PORT}`);
  const proc = spawn("anvil", ["--port", String(PORT), "--chain-id", String(CHAIN_ID), "--silent"], { stdio: "ignore" });
  for (let i = 0; i < 100; i++) {
    if (!(await throws(() => client.getChainId()))) return proc;
    await new Promise((r) => setTimeout(r, 100));
  }
  proc.kill();
  throw new Error("anvil did not start");
}

async function main() {
  const claims = generateClaims(SEED, N);
  const csv = claimsCsv(claims);
  await mkdir(join(HERE, "build"), { recursive: true });
  await writeFile(join(HERE, "build", "claims.csv"), csv);
  const checksumList = `${sha256Hex(new TextEncoder().encode(csv)).slice(2)}  claims.csv\n`;
  await writeFile(join(HERE, "build", "SHA256SUMS"), checksumList);
  const rawChecksumsSha256 = sha256Hex(new TextEncoder().encode(checksumList));
  const total = claims.reduce((n, c) => n + c.amount, 0n);

  const anvil = await startAnvil();
  try {
    const wallet = createWalletClient({ chain, transport: http(RPC), account: deployer });
    const deploy = async (name: string, args: unknown[]) => {
      const a = await artifact(name);
      const hash = await wallet.deployContract({ abi: a.abi, bytecode: a.bytecode.object, args } as never);
      return (await client.waitForTransactionReceipt({ hash })).contractAddress!.toLowerCase() as Hex;
    };
    const base = { id: PACKAGE_ID, claims, chainId: CHAIN_ID, symbol: "TST", decimals: 18, rawChecksumsSha256, sourceNote: `synthetic: ${N} claims, seed ${SEED}, src/claims.ts` };
    const root = buildPackage({ ...base, contract: `0x${"0".repeat(40)}`, token: `0x${"0".repeat(40)}` }).root;
    const token = await deploy("TestToken", [total]);
    const contract = await deploy("MerkleDistributor", [token, root]);
    await client.waitForTransactionReceipt({
      hash: await wallet.writeContract({ address: token, abi: parseAbi(["function transfer(address,uint256) returns (bool)"]), functionName: "transfer", args: [contract, total] }),
    });

    const built = buildPackage({ ...base, contract, token });
    const pkgDir = join(HERE, "afterlight-package");
    await rm(pkgDir, { recursive: true, force: true });
    for (const [path, bytes] of built.files) {
      await mkdir(dirname(join(pkgDir, path)), { recursive: true });
      await writeFile(join(pkgDir, path), bytes);
    }
    const archive = await openPackage(folderReader(pkgDir), inflate);
    const seg = built.manifest.claimSets[0]!.segments[0]!;
    await archive.read(seg.path);
    check("package written and reopened from the folder with openPackage (canonical manifest, segment SHA-256 checked)", archive.manifestSha256 === sha256Hex(built.files.get("afterlight.json")!), {
      manifestSha256: archive.manifestSha256,
      segment: seg,
    });
    const onchainRoot = (await client.readContract({ address: contract, abi: parseAbi(["function merkleRoot() view returns (bytes32)"]), functionName: "merkleRoot" })).toLowerCase();
    check("package root equals the deployed merkleRoot()", onchainRoot === built.root, { onchainRoot, packageRoot: built.root });

    const adapter = merkleDistributorAdapter({ chainId: CHAIN_ID, contract });
    const v = await adapter.verify!(archive, eth);
    check("verify(): every check on the archive and the contract passes", v.ok, v.details);

    const A = claims[4242]!;
    const B = claims[13579]!;
    const accountA = bytesToHex(A.account);
    const accountB = bytesToHex(B.account);
    const fresh = merkleDistributorAdapter({ chainId: CHAIN_ID, contract });
    let t = performance.now();
    const [eA, ...extra] = await fresh.find(archive, accountA);
    const findColdMs = performance.now() - t;
    t = performance.now();
    await fresh.find(archive, accountB);
    const findWarmMs = performance.now() - t;
    check("find: listed account has exactly one entitlement with its index and amount", !!eA && !extra.length && claimOf(eA).index === A.index && claimOf(eA).amount === A.amount && eA.payout === accountA, {
      account: accountA,
      index: A.index,
      amount: A.amount,
      proofLength: eA && claimOf(eA).proof.length,
      findColdMs: Math.round(findColdMs),
      findWarmMs: Math.round(findWarmMs),
    });

    const fromAccount = await recover(adapter, archive, accountA, eth);
    check("recover from the account: claimable, simulation ok", fromAccount.length === 1 && fromAccount[0]!.status.claimable && fromAccount[0]!.simulation.ok, fromAccount[0] && { status: fromAccount[0].status, simulation: fromAccount[0].simulation, sender: fromAccount[0].sender });
    const fromThird = await recover(adapter, archive, accountA, eth, thirdParty.address);
    check("recover from an unrelated third party: claimable, simulation ok", fromThird.length === 1 && fromThird[0]!.status.claimable && fromThird[0]!.simulation.ok, fromThird[0] && { simulation: fromThird[0].simulation, sender: fromThird[0].sender });

    const outsider = bytesToHex(keccak256(new TextEncoder().encode("not in the list")).slice(0, 20));
    const none = await recover(adapter, archive, outsider, eth);
    check("recover for an address not in the list: no entitlements", none.length === 0 && !claims.some((c) => bytesToHex(c.account) === outsider), { outsider });

    const forge = (patch: Partial<DistributorClaim>): Entitlement => {
      const claim = { ...claimOf(eA!), ...patch };
      return { ...eA!, assets: [{ ...eA!.assets[0]!, amount: claim.amount }], claim };
    };
    const forged = {
      "amount + 1": forge({ amount: A.amount + 1n }),
      "wrong index": forge({ index: A.index + 1n }),
      "flipped proof bit": forge({ proof: [flipBit(claimOf(eA!).proof[0]!), ...claimOf(eA!).proof.slice(1)] }),
    };
    for (const [name, e] of Object.entries(forged)) {
      const a = await assess(adapter, e, eth, thirdParty.address);
      const reason = a.simulation.ok ? "" : a.simulation.reason;
      check(`forged claim (${name}) reverts in simulation`, a.status.claimable && !a.simulation.ok && reason.includes("Invalid proof"), { status: a.status, reason: reason.split("\n").find((l) => l.includes("Invalid proof")) ?? reason.slice(0, 200) });
      const refused = await throws(() => adapter.fromCapsule(JSON.parse(JSON.stringify(adapter.toCapsule(e)))));
      check(`forged claim (${name}) is refused offline by fromCapsule`, !!refused, { refused });
    }

    const tx = fromThird[0]!.transaction;
    const third = createWalletClient({ chain, transport: http(RPC), account: thirdParty });
    const balance = (who: Hex) => client.readContract({ address: token, abi: erc20, functionName: "balanceOf", args: [who] });
    const [before, distBefore, thirdBefore] = await Promise.all([balance(accountA), balance(contract), balance(thirdParty.address)]);
    const hash = await third.sendTransaction({ to: tx.to, data: tx.data, value: tx.value });
    const receipt = await client.waitForTransactionReceipt({ hash });
    const [after, distAfter, thirdAfter] = await Promise.all([balance(accountA), balance(contract), balance(thirdParty.address)]);
    check("real claim sent by a third party: account balance rose by exactly amount, distributor fell by amount, sender got nothing", receipt.status === "success" && after - before === A.amount && distBefore - distAfter === A.amount && thirdAfter === thirdBefore, {
      txHash: hash,
      gasUsed: receipt.gasUsed,
      sender: thirdParty.address,
      before,
      after,
      delta: after - before,
      amount: A.amount,
    });

    const again = await recover(adapter, archive, accountA, eth, thirdParty.address);
    check("after the claim: recover shows claimed, not claimable, no simulation", again.length === 1 && again[0]!.status.claimed && !again[0]!.status.claimable && !again[0]!.simulation.ok, again[0] && { status: again[0].status, simulation: again[0].simulation });
    const replay = await throws(() => eth.call(tx.to, tx.data, thirdParty.address));
    check("after the claim: the same calldata reverts on chain (already claimed)", !!replay && replay.includes("already claimed"), { replay });

    const [eB] = await adapter.find(archive, accountB);
    const capsule = JSON.parse(JSON.stringify(adapter.toCapsule(eB!))) as Record<string, unknown>;
    const fromCap = adapter.fromCapsule(capsule);
    const capAssess = await assess(adapter, fromCap, eth);
    check("capsule round trip: toCapsule -> JSON -> fromCapsule -> assess is claimable and simulates", capAssess.status.claimable && capAssess.simulation.ok && capAssess.transaction.data === (await adapter.transaction(eB!, eth)).data, {
      capsuleBytes: JSON.stringify(capsule).length,
      account: accountB,
    });
    const proof = capsule.proof as Hex[];
    const tampered: Record<string, Record<string, unknown>> = {
      amount: { ...capsule, amount: (B.amount + 1n).toString() },
      index: { ...capsule, index: (B.index + 1n).toString() },
      account: { ...capsule, account: accountA },
      "proof bit": { ...capsule, proof: [flipBit(proof[0]!), ...proof.slice(1)] },
      "proof dropped": { ...capsule, proof: proof.slice(1) },
      root: { ...capsule, root: flipBit(capsule.root as Hex) },
      contract: { ...capsule, contract: token },
      chainId: { ...capsule, chainId: 1 },
      "extra field": { ...capsule, sender: thirdParty.address },
    };
    const refusals = Object.fromEntries(await Promise.all(Object.entries(tampered).map(async ([k, c]) => [k, await throws(() => adapter.fromCapsule(c))] as const)));
    check("tampered capsules are refused by fromCapsule", Object.values(refusals).every(Boolean), refusals);
    const displayTamper = adapter.fromCapsule({ ...capsule, symbol: "USDC" });
    const displayStatus = await adapter.status(eth, displayTamper);
    check("capsule with a tampered symbol passes fromCapsule (not committed by the leaf) but status refuses it", !displayStatus.claimable, displayStatus);

    const pinned = merkleDistributorAdapter({ chainId: CHAIN_ID, contract, root: onchainRoot as Hex });
    const [eP] = await pinned.find(archive, accountB);
    check("trust: adapter pinned to the on-chain root finds the same entitlement", !!eP && JSON.stringify(pinned.toCapsule(eP)) === JSON.stringify(capsule));
    const wrongPin = await throws(() => merkleDistributorAdapter({ chainId: CHAIN_ID, contract, root: flipBit(onchainRoot as Hex) }).find(archive, accountB));
    check("trust: adapter pinned to another root refuses the package", !!wrongPin, { wrongPin });

    const doctoredClaims = claims.map((c) => (c === B ? { ...c, amount: c.amount * 1000n } : c));
    const doctored = await openPackage(mapReader(buildPackage({ ...base, claims: doctoredClaims, contract, token }).files), inflate);
    const [eD] = await adapter.find(doctored, accountB);
    const dAssess = await assess(adapter, eD!, eth);
    const dRaw = await throws(() => eth.call(contract, dAssess.transaction.data));
    const dPinned = await throws(() => pinned.find(doctored, accountB));
    check("trust: doctored package (amount x1000, re-rooted, self-consistent) is caught: status refuses, raw call reverts, pinned find refuses", !!eD && claimOf(eD).amount === B.amount * 1000n && !dAssess.status.claimable && !dAssess.simulation.ok && !!dRaw && !!dPinned, {
      status: dAssess.status,
      rawCall: dRaw,
      pinnedFind: dPinned,
    });

    const segBytes = built.files.get(seg.path)!;
    const body = gunzipSync(segBytes.subarray(HEADER_BYTES));
    const half = body.length >> 1;
    const twoMembers = concat(segBytes.subarray(0, HEADER_BYTES), gzipSync(body.subarray(0, half)), gzipSync(body.subarray(half)));
    const m2 = structuredClone(built.manifest);
    Object.assign(m2.claimSets[0]!.segments[0]!, { bytes: twoMembers.length, sha256: sha256Hex(twoMembers) });
    const files2 = new Map([["afterlight.json", manifestBytes(m2)], [seg.path, twoMembers]]);
    const lenient = await throws(async () => (await merkleDistributorAdapter({ chainId: CHAIN_ID, contract }).find(await openPackage(mapReader(files2), async (g, max) => new Uint8Array(gunzipSync(g, { maxOutputLength: max }))), accountB)));
    const strict = await throws(async () => merkleDistributorAdapter({ chainId: CHAIN_ID, contract }).find(await openPackage(mapReader(files2), inflate), accountB));
    check("format: a two-member gzip segment (FORMAT.md says reject) is accepted with node's gunzip, refused with the strict inflate", lenient === null && !!strict, { lenientGunzip: lenient ?? "accepted", strictGunzip: strict });

    // Adapters without their own guards, so any refusal below comes from assess itself.
    const unguarded = (contracts: typeof adapter.contracts) => ({
      ...adapter,
      contracts,
      status: async () => ({ claimed: false, claimable: true }),
      transaction: async (e: Entitlement) => ({ chainId: e.chainId, to: e.contract, value: 0n as const, data: tx.data }),
    });
    const other = { ...eB!, contract: token };
    const viaAdapter = await throws(() => assess(adapter, other, eth));
    const viaUnguarded = await throws(() => assess(unguarded(adapter.contracts), other, eth));
    const notTrusted = (m: string | null) => !!m && m.includes("is not a payout contract");
    check("assess refuses an entitlement naming a contract outside adapter.contracts (real adapter and an unguarded one)", notTrusted(viaAdapter) && notTrusted(viaUnguarded), {
      contract: token,
      viaAdapter,
      viaUnguarded,
    });

    const nobody = `0x${"de".repeat(20)}` as Hex;
    const noCode = await throws(() => assess(unguarded([{ chainId: CHAIN_ID, address: nobody }]), { ...eB!, contract: nobody }, eth));
    check("assess refuses a destination with no code (even when the adapter lists it)", !!noCode && noCode.includes("has no code"), { to: nobody, refused: noCode });

    const m3 = structuredClone(built.manifest);
    m3.claimSets[0]!.segments[0]!.path = "../outside/t00.afs";
    const unsafe = await throws(() => openPackage(mapReader(new Map([["afterlight.json", manifestBytes(m3)], ["../outside/t00.afs", segBytes]])), inflate));
    check("openPackage refuses a manifest with a ../ path", !!unsafe && unsafe.includes("unsafe path"), { refused: unsafe });

    const uni = bytesToHex(uniswapLayoutRoot(claims));
    check("evidence: Uniswap's own tree layout gives a different root for the same leaves", uni !== built.root, { openzeppelinStandard: built.root, uniswapBalanceTree: uni });

    const allPassed = checks.every((c) => c.pass);
    const results = {
      adapter: adapter.id,
      allPassed,
      chain: { rpc: RPC, chainId: CHAIN_ID, anvil: true },
      claims: { count: N, seed: SEED, total, rawChecksumsSha256 },
      contracts: { token, distributor: contract, merkleRoot: onchainRoot },
      package: { dir: "afterlight-package", manifestSha256: archive.manifestSha256, segment: seg },
      checks,
    };
    await writeFile(join(HERE, "results.json"), JSON.stringify(results, (_, x) => (typeof x === "bigint" ? x.toString() : x), 2) + "\n");
    console.log(`\n${checks.filter((c) => c.pass).length}/${checks.length} passed; results.json written`);
    if (!allPassed) process.exitCode = 1;
  } finally {
    anvil.kill("SIGTERM");
  }
}

await main();
