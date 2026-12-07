#!/usr/bin/env node
// afterlight: verify a recovery package, look up a claim, build the unsigned transaction, fetch the package from X Layer
// (through SiteRegistry, or through the seal's Lifeboat when SiteRegistry, the container, names or gateways fail).
import { mkdirSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { Worker, isMainThread, parentPort } from "node:worker_threads";
import { dirname, join } from "node:path";
import { decodeErrorResult, decodeFunctionResult, encodeFunctionData, type Hex } from "viem";
import {
  HEADER_BYTES, bytesToHex, decodeBody, decodeHeader, findRecord, hexToBytes, sha256Hex, type ClaimSet, type PackageManifest,
} from "@afterlight/core";
import {
  BLAST_EXIT_ABI, CAPSULE_FORMAT, assertCompleteBlastPackage, assertKnownBlastExit, blastTree, checkBlastCapsule, checkClaimTx, decodeRedeemerBody, treeIndexOf,
  type BlastCapsule,
} from "@afterlight/blast";
import { createRpcPool } from "@afterlight/engine/rpc";
import { gunzipOne } from "./gzip.ts";
import { checkSeal, sealCandidates } from "./seal.ts";
import { crossCheckLifeboat, folderSource, lifeboatSource, loadManifest, rpcCall, xlayerSource, type PackageSource } from "./package-source.ts";
import { ZKEVM, ZKEVM_ABI, buildClaim, preserve, type PreservedClaim } from "@afterlight/polygon-zkevm";

// Every host this process contacts is recorded; hosts in AFTERLIGHT_BLOCK are refused (the Walkaway Test for the CLI).
const contacted = new Map<string, number>();
const blocked = (process.env.AFTERLIGHT_BLOCK ?? "").split(",").filter(Boolean);
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const host = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url).host;
  if (blocked.some((b) => host === b || host.endsWith(`.${b}`))) throw new Error(`blocked host ${host}`);
  contacted.set(host, (contacted.get(host) ?? 0) + 1);
  return realFetch(input, init);
}) as typeof fetch;
process.on("exit", () => {
  if (isMainThread && process.argv.includes("--show-hosts")) console.error(`hosts contacted: ${JSON.stringify(Object.fromEntries(contacted))}${blocked.length ? `; refused: ${blocked.join(", ")}` : ""}`);
});

const ETH_RPCS = (process.env.ETH_RPC ?? "https://ethereum-rpc.publicnode.com,https://eth.drpc.org,https://1rpc.io/eth").split(",");
const XLAYER_RPCS = (process.env.XLAYER_RPC ?? "https://xlayerrpc.okx.com,https://rpc.xlayer.tech,https://xlayer.drpc.org").split(",");

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

async function source(): Promise<PackageSource> {
  const container = arg("container") as `0x${string}` | undefined;
  if (container) return xlayerSource(container, XLAYER_RPCS, arg("block"));
  const processor = arg("processor");
  if (arg("seal") || processor) {
    const { pins, reasons } = await sealCandidates(XLAYER_RPCS, arg("seal"), processor, BigInt(arg("circuit") ?? "1"));
    for (const p of pins) {
      try {
        const src = await lifeboatSource(p, XLAYER_RPCS);
        crossCheckLifeboat(src.paths, (await loadManifest(src)).manifest);
        return src;
      } catch (e) {
        reasons.push(`${p.seal}: ${(e as Error).message}`);
      }
    }
    throw new Error(`no node showed a seal whose Lifeboat passes the checks; refusing (${reasons.join("; ")})`);
  }
  return folderSource(arg("dir") ?? ".");
}

async function ethCall(to: string, data: Hex, from?: string): Promise<Hex> {
  return rpcCall(ETH_RPCS, "eth_call", [{ to, data, ...(from ? { from } : {}) }, "latest"]);
}

async function rootAccepted(contract: string, root: Hex): Promise<boolean> {
  const data = await ethCall(contract, encodeFunctionData({ abi: BLAST_EXIT_ABI, functionName: "roots", args: [root] }));
  return decodeFunctionResult({ abi: BLAST_EXIT_ABI, functionName: "roots", data });
}

async function readVerified(src: PackageSource, m: PackageManifest, path: string): Promise<Uint8Array> {
  const entry = m.files.find((f) => f.path === path) ?? m.claimSets.flatMap((s) => [...s.segments, ...(s.redeemerIndex ?? [])]).find((f) => f.path === path);
  if (!entry) throw new Error(`${path} is not listed in the manifest`);
  const b = await src.read(path);
  if (sha256Hex(b) !== entry.sha256.toLowerCase()) throw new Error(`${path}: SHA-256 does not match the manifest`);
  return b;
}

function segmentRecords(file: Uint8Array) {
  const h = decodeHeader(file);
  if (h.rawLength > 64 * 1024 * 1024) throw new Error("segment body larger than 64 MiB");
  return { h, records: decodeBody(gunzipOne(file.subarray(HEADER_BYTES), h.rawLength), h.leafCount, h.rawLength) };
}

// Rebuilding a tree is CPU-bound, so `verify` checks segments on worker threads running this same file.
interface TreeJob { file: Uint8Array; bits: number; tree: number; engine?: "js" }
interface TreeResult { root: Hex; headerRoot: string; leaves: number; partitionOk: boolean; pairs: string[] }

async function checkTree({ file, bits, tree, engine }: TreeJob): Promise<TreeResult> {
  const { h, records } = segmentRecords(file);
  const pairs: string[] = [];
  for (const r of records) for (const x of r.list) pairs.push(`${bytesToHex(x)}:${bytesToHex(r.account)}`);
  return {
    root: (await blastTree(records, undefined, { engine })).root, headerRoot: h.root, leaves: records.length,
    partitionOk: records.every((r) => treeIndexOf(r.account, bits) === tree), pairs,
  };
}

if (!isMainThread) parentPort!.on("message", async (job: TreeJob) => parentPort!.postMessage(await checkTree(job)));

function treePool(size: number) {
  const idle = Array.from({ length: size }, () => new Worker(new URL(import.meta.url), { execArgv: process.execArgv }));
  const all = [...idle];
  const queue: [TreeJob, (r: TreeResult) => void, (e: Error) => void][] = [];
  const pump = () => {
    while (idle.length && queue.length) {
      const w = idle.pop()!;
      const [job, ok, bad] = queue.shift()!;
      const onError = (e: Error) => bad(e);
      w.once("error", onError);
      w.once("message", (r: TreeResult) => { w.off("error", onError); idle.push(w); ok(r); pump(); });
      w.postMessage(job, [job.file.buffer as ArrayBuffer]);
    }
  };
  return {
    run: (job: TreeJob) => new Promise<TreeResult>((ok, bad) => { queue.push([job, ok, bad]); pump(); }),
    close: () => Promise.all(all.map((w) => w.terminate())),
  };
}

function limiter(n: number) {
  let active = 0;
  const waiting: (() => void)[] = [];
  return async <T>(fn: () => Promise<T>): Promise<T> => {
    if (active >= n) await new Promise<void>((r) => waiting.push(r));
    active++;
    try {
      return await fn();
    } finally {
      active--;
      waiting.shift()?.();
    }
  };
}

async function verify() {
  const src = await source();
  const t0 = Date.now();
  const { manifest: m, sha256 } = await loadManifest(src);
  assertCompleteBlastPackage(m.claimSets);
  const pinned = arg("pinned");
  const report: Record<string, unknown> = { source: src.label, manifestSha256: sha256, completeAgainstBlastConstants: true, pinnedMatches: pinned ? pinned.toLowerCase() === sha256 : "not checked" };
  // X Layer may be gone; a copy then stands on Ethereum alone, and --pinned (the card's manifest hash) replaces the seal.
  if (m.home && !process.argv.includes("--offline")) report.seal = await checkSeal(m.home, sha256, XLAYER_RPCS).catch((e) => ({ unreachable: `X Layer not reachable (${String((e as Error).message).slice(0, 80)}); check --pinned against your recovery card instead` }));
  let files = 0, bytes = 0, roots = 0, accepted = 0, segs = 0;
  const segPairs = new Set<string>();
  for (const f of m.files) {
    bytes += (await readVerified(src, m, f.path)).length;
    files++;
  }
  const offline = process.argv.includes("--offline");
  // --sequential reproduces the original one-at-a-time behaviour, for like-for-like timing.
  const sequential = process.argv.includes("--sequential");
  const pool = treePool(sequential ? 1 : Math.max(1, Math.min(8, availableParallelism() - 1)));
  const reads = limiter(sequential ? 1 : 4);
  const ethCalls = limiter(1);
  const pending: { contract: Hex; root: Hex }[] = [];
  try {
    for (const set of m.claimSets) {
      await Promise.all(set.segments.map(async (s) => {
        const file = await reads(() => readVerified(src, m, s.path));
        bytes += file.length;
        files++;
        const r = await pool.run({ file: file.slice(), bits: set.partition.bits, tree: s.tree, ...(process.argv.includes("--js-merkle") ? { engine: "js" as const } : {}) });
        if (!r.partitionOk) throw new Error(`${s.path}: an account is in the wrong tree`);
        for (const p of r.pairs) segPairs.add(p);
        if (r.root === s.root.toLowerCase() && r.headerRoot === r.root && r.leaves === s.leaves) roots++;
        if (!offline && sequential && (await ethCalls(() => rootAccepted(set.contract, r.root)))) accepted++;
        if (!offline && !sequential) pending.push({ contract: set.contract as Hex, root: r.root });
        process.stderr.write(`\r${++segs} trees checked`);
      }));
      // The redeemer index must list exactly the (redeemer, account) pairs in the segments, no more and no fewer.
      const idxPairs = new Set<string>();
      for (const r of set.redeemerIndex ?? []) {
        const file = await readVerified(src, m, r.path);
        bytes += file.length;
        files++;
        const map = decodeRedeemerBody(gunzipOne(file.subarray(8), 64 * 1024 * 1024), new DataView(file.buffer, file.byteOffset).getUint32(4));
        for (const [red, accounts] of map) for (const a of accounts) idxPairs.add(`0x${red}:${bytesToHex(a)}`);
      }
      if (set.redeemerIndex && (idxPairs.size !== segPairs.size || [...segPairs].some((p) => !idxPairs.has(p)))) throw new Error(`${set.id}: redeemer index does not match the segments' redeemer lists`);
      segPairs.clear();
    }
  } finally {
    await pool.close();
  }
  // All 65 root checks as JSON-RPC batches (split automatically if a provider refuses large batches).
  if (pending.length) {
    const res = await createRpcPool(ETH_RPCS, { maxBatch: 20 }).batch(pending.map((x) => ({ to: x.contract, data: encodeFunctionData({ abi: BLAST_EXIT_ABI, functionName: "roots", args: [x.root] }) })));
    accepted += res.filter((d) => decodeFunctionResult({ abi: BLAST_EXIT_ABI, functionName: "roots", data: d as Hex })).length;
  }
  process.stderr.write("\n");
  Object.assign(report, {
    files, bytes, trees: segs, rootsRebuilt: roots, rootsAcceptedOnEthereum: process.argv.includes("--offline") ? "skipped (--offline)" : accepted,
    seconds: (Date.now() - t0) / 1000, ok: roots === segs && (process.argv.includes("--offline") || accepted === segs) && report.pinnedMatches !== false,
  });
  console.log(JSON.stringify(report, null, 1));
  if (!report.ok) process.exit(1);
}

interface Found {
  set: ClaimSet;
  account: Hex;
  eth: bigint;
  usd: bigint;
  redeemers: Hex[];
  proof: Hex[];
  root: Hex;
  segment: { path: string; sha256: Hex };
}

async function find(src: PackageSource, m: PackageManifest, account: Hex): Promise<Found[]> {
  const out: Found[] = [];
  for (const set of m.claimSets) {
    assertKnownBlastExit(set.contract);
    const t = treeIndexOf(hexToBytes(account), set.partition.bits);
    const seg = set.segments.find((s) => s.tree === t)!;
    const { records } = segmentRecords(await readVerified(src, m, seg.path));
    const r = findRecord(records, hexToBytes(account));
    if (!r) continue;
    const { root, proof } = await blastTree(records, records.indexOf(r));
    if (root !== seg.root.toLowerCase()) throw new Error("proof does not reach the manifest root");
    out.push({ set, account, eth: r.a, usd: r.b, redeemers: r.list.map(bytesToHex), proof: proof as Hex[], root: seg.root, segment: { path: seg.path, sha256: seg.sha256 } });
  }
  return out;
}

// Status, root and simulation on Ethereum for one claim; used for package lookups and for capsules alike.
async function onEthereum(contract: Hex, account: Hex, eth: bigint, usd: bigint, redeemers: Hex[], proof: Hex[], root: Hex, from: Hex) {
  const data = encodeFunctionData({ abi: BLAST_EXIT_ABI, functionName: "claim", args: [account, eth, usd, redeemers, proof, root] });
  const claimed = decodeFunctionResult({ abi: BLAST_EXIT_ABI, functionName: "claimed", data: await ethCall(contract, encodeFunctionData({ abi: BLAST_EXIT_ABI, functionName: "claimed", args: [account] })) });
  let simulation = "skipped: already claimed";
  if (!claimed) {
    try {
      await ethCall(contract, data, from);
      simulation = `ok: Ethereum would pay ${eth} wei ETH and ${usd} wei DAI to ${from}`;
    } catch (e) {
      const d = (e as { data?: Hex }).data;
      simulation = `reverted: ${d ? decodeErrorResult({ abi: BLAST_EXIT_ABI, data: d }).errorName : (e as Error).message}`;
    }
  }
  return {
    account, entitlement: { ethWei: eth.toString(), daiWei: usd.toString() }, claimed,
    remaining: claimed ? { ethWei: "0", daiWei: "0" } : { ethWei: eth.toString(), daiWei: usd.toString() },
    whoCanSend: [account, ...redeemers], root, rootAcceptedOnEthereum: await rootAccepted(contract, root), simulation,
    unsignedTransaction: { chainId: 1, to: contract, value: "0", data },
    checkBeforeSigning: ((c) => (c.ok ? "ok: Ethereum, value 0, Blast's contract, canonical claim, proof reaches Blast's root, sender allowed" : c.problems))(checkClaimTx({ chainId: 1, to: contract, value: 0, data }, from)),
  };
}

async function lookup() {
  const account = (process.argv[3] ?? "").toLowerCase() as Hex;
  if (!/^0x[0-9a-f]{40}$/.test(account)) throw new Error("usage: afterlight lookup <0xaddress> [--dir D | --container C | --seal S] [--from SENDER] [--capsule FILE]");
  const src = await source();
  const { manifest: m, sha256 } = await loadManifest(src);
  assertCompleteBlastPackage(m.claimSets);
  const from = (arg("from") ?? account) as Hex;
  const found = await find(src, m, account);
  if (!found.length) console.log(`${account}: no entry in this package`);
  for (const f of found) console.log(JSON.stringify({ claimSet: f.set.label, ...(await onEthereum(f.set.contract as Hex, f.account, f.eth, f.usd, f.redeemers, f.proof, f.root, from)) }, null, 1));
  const out = arg("capsule");
  if (out && found.length) {
    const capsules: BlastCapsule[] = found.map((f) => ({
      format: CAPSULE_FORMAT, adapter: "blast-exit-v1", chainId: 1, contract: f.set.contract as Hex, account, ethWei: f.eth.toString(), daiWei: f.usd.toString(),
      redeemers: f.redeemers, proof: f.proof, root: f.root, from: { manifestSha256: sha256, segment: f.segment.path, segmentSha256: f.segment.sha256 },
    }));
    capsules.forEach(checkBlastCapsule);
    writeFileSync(out, JSON.stringify(capsules.length === 1 ? capsules[0] : capsules, null, 1));
    console.error(`saved ${capsules.length} recovery capsule(s) to ${out}; check or claim later with: afterlight capsule ${out}`);
  }
}

// A capsule needs only Ethereum: X Layer is never contacted.
async function capsule() {
  const raw = JSON.parse((await import("node:fs")).readFileSync(process.argv[3] ?? "", "utf8"));
  for (const c of (Array.isArray(raw) ? raw : [raw]) as BlastCapsule[]) {
    const { tree, setId } = checkBlastCapsule(c);
    const from = (arg("from") ?? c.account).toLowerCase() as Hex;
    console.log(JSON.stringify({ capsule: "valid offline (known BlastExit, Blast's root for this tree, proof reaches it)", claimSet: setId, tree,
      ...(await onEthereum(c.contract, c.account, BigInt(c.ethWei), BigInt(c.daiWei), c.redeemers, c.proof, c.root, from)) }, null, 1));
  }
}

async function fetchPackage() {
  const out = arg("out") ?? "afterlight-package";
  const src = await source();
  const { manifest: m, sha256 } = await loadManifest(src);
  assertCompleteBlastPackage(m.claimSets);
  const all = [...m.files.map((f) => f.path), ...m.claimSets.flatMap((s) => [...s.segments.map((g) => g.path), ...(s.redeemerIndex ?? []).map((r) => r.path)])];
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "afterlight.json"), await src.read("afterlight.json"));
  for (const [i, p] of all.entries()) {
    if (!/^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/.test(p) || p.split("/").some((s) => s === "." || s === "..")) throw new Error(`unsafe path in manifest: ${p}`);
    const b = await readVerified(src, m, p);
    mkdirSync(dirname(join(out, p)), { recursive: true });
    writeFileSync(join(out, p), b);
    process.stderr.write(`\r${i + 1}/${all.length} files`);
  }
  process.stderr.write("\n");
  console.log(`saved ${all.length + 1} verified files to ${out} (manifest ${sha256})`);
}

async function zkevmPreserve() {
  const address = (process.argv[3] ?? "").toLowerCase() as Hex;
  const out = arg("out") ?? `zkevm-claims-${address}.json`;
  const claims = await preserve(address, (to, data) => ethCall(to, data));
  writeFileSync(out, JSON.stringify(claims, null, 1));
  console.log(`preserved ${claims.length} exit(s) for ${address} in ${out}; every leaf reaches the local exit root on Ethereum`);
}

async function zkevmClaim() {
  const claims = JSON.parse((await import("node:fs")).readFileSync(process.argv[3]!, "utf8")) as PreservedClaim[];
  for (const p of claims) {
    const b = await buildClaim(p, (to, data) => ethCall(to, data));
    let simulation = "skipped: already claimed";
    if (!b.claimed) {
      try {
        await ethCall(b.to, b.data, p.destinationAddress);
        simulation = `ok: Ethereum would pay ${p.amount} (origin token ${p.originToken} on network ${p.originNetwork}) to ${p.destinationAddress}`;
      } catch (e) {
        const d = (e as { data?: Hex }).data;
        simulation = `reverted: ${d ? decodeErrorResult({ abi: ZKEVM_ABI, data: d }).errorName : (e as Error).message}`;
      }
    }
    console.log(JSON.stringify({ depositCount: p.depositCount, destination: p.destinationAddress, amount: p.amount, anchoredTo: b.anchoredTo, claimed: b.claimed,
      localExitRootOnEthereum: b.localExitRootOnEthereum, rollupExitRootRebuiltFromEthereum: b.rollupExitRoot, globalExitRootKnown: b.gerKnown, simulation,
      unsignedTransaction: { chainId: 1, to: b.to, value: "0", data: b.data } }, null, 1));
  }
}

// Before signing: the transaction a wallet is about to send, checked offline against Blast's roots.
async function checkTx() {
  const src = process.argv[3];
  const text = !src || src === "-" ? await new Promise<string>((r) => { let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => r(s)); }) : (await import("node:fs")).readFileSync(src, "utf8");
  const t = JSON.parse(text);
  const r = checkClaimTx({ chainId: t.chainId ?? t.chain_id ?? 1, to: t.to, value: t.value ?? 0, data: t.data ?? t.input }, arg("from") ?? t.from);
  console.log(JSON.stringify(r, null, 1));
  if (!r.ok) process.exit(1);
}

const cmd = isMainThread ? process.argv[2] : "worker";
const version = async () => console.log("afterlight 1.0.0 (package format afterlight-package/1)");
const run = { verify, lookup, capsule, fetch: fetchPackage, "check-tx": checkTx, "zkevm-preserve": zkevmPreserve, "zkevm-claim": zkevmClaim, version, "--version": version }[cmd as "verify"];
if (isMainThread && !run) {
  console.log(`afterlight verify [--dir D | --container 0x… [--block 0x…]] [--pinned 0x…] [--offline]
afterlight lookup <0xaddress> [--dir D | --container 0x…] [--from 0xSENDER] [--capsule FILE]
afterlight capsule <FILE> [--from 0xSENDER]          (a saved recovery capsule; Ethereum only, never X Layer)
afterlight check-tx <FILE | -> [--from 0xSENDER]       (offline: a claim transaction before you sign it, as JSON {chainId, to, value, data})
afterlight fetch --container 0x… --out DIR
Lifeboat (no SiteRegistry, container, name or gateway): use --seal 0x… or --processor 0x… [--circuit 1] instead of --container
afterlight zkevm-preserve <0xaddress> [--out FILE]   (asks Polygon's claimer API once, checks against Ethereum)
afterlight zkevm-claim <FILE>                          (Ethereum only; never contacts Polygon)
Add --show-hosts to print every host contacted. Env: ETH_RPC, XLAYER_RPC (comma-separated)`);
  process.exit(cmd ? 1 : 0);
}
if (isMainThread) run().catch((e) => {
  console.error(String((e as Error).message ?? e));
  process.exit(1);
});
