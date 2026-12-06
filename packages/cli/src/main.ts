#!/usr/bin/env node
// afterlight: verify a recovery package, look up a claim, build the unsigned transaction, fetch the package from X Layer
// (through SiteRegistry, or through the seal's Lifeboat when SiteRegistry, the container, names or gateways fail).
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { gunzipSync } from "node:zlib";
import { decodeErrorResult, decodeFunctionResult, encodeFunctionData, type Hex } from "viem";
import {
  HEADER_BYTES, buildStandardTree, bytesToHex, decodeBody, decodeHeader, findRecord, hexToBytes, nodeIndexOf, proofFor,
  rootFromProof, sha256Hex, type ClaimSet, type PackageManifest,
} from "@afterlight/core";
import { BLAST_EXIT_ABI, assertCompleteBlastPackage, assertKnownBlastExit, blastLeafOf, decodeRedeemerBody, treeIndexOf } from "@afterlight/blast";
import { checkSeal, holderOf, readSeal } from "./seal.ts";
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
  if (process.argv.includes("--show-hosts")) console.error(`hosts contacted: ${JSON.stringify(Object.fromEntries(contacted))}${blocked.length ? `; refused: ${blocked.join(", ")}` : ""}`);
});

const ETH_RPCS = (process.env.ETH_RPC ?? "https://ethereum-rpc.publicnode.com,https://eth.drpc.org,https://1rpc.io/eth").split(",");
const XLAYER_RPCS = (process.env.XLAYER_RPC ?? "https://rpc.xlayer.tech,https://xlayerrpc.okx.com,https://xlayer.drpc.org").split(",");

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

async function source(): Promise<PackageSource> {
  const container = arg("container") as `0x${string}` | undefined;
  if (container) return xlayerSource(container, XLAYER_RPCS, arg("block"));
  const processor = arg("processor");
  const seal = arg("seal") ?? (processor ? await holderOf(XLAYER_RPCS, processor, BigInt(arg("circuit") ?? "1")) : undefined);
  if (seal) {
    const pins = await readSeal(XLAYER_RPCS, seal);
    if (!pins) throw new Error(`${seal} is not an AfterlightSeal (runtime code differs); refusing its Lifeboat`);
    if (processor && pins.processor !== processor.toLowerCase()) throw new Error("the seal does not belong to this processor");
    if ((await holderOf(XLAYER_RPCS, pins.processor, pins.circuitId)) !== pins.seal) throw new Error(`${seal} has AfterlightSeal's code but does not hold circuit #${pins.circuitId}; refusing its Lifeboat`);
    const src = await lifeboatSource(pins, XLAYER_RPCS);
    crossCheckLifeboat(src.paths, (await loadManifest(src)).manifest);
    return src;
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
  return { h, records: decodeBody(new Uint8Array(gunzipSync(file.subarray(HEADER_BYTES), { maxOutputLength: h.rawLength })), h.leafCount, h.rawLength) };
}

async function verify() {
  const src = await source();
  const t0 = Date.now();
  const { manifest: m, sha256 } = await loadManifest(src);
  assertCompleteBlastPackage(m.claimSets);
  const pinned = arg("pinned");
  const report: Record<string, unknown> = { source: src.label, manifestSha256: sha256, completeAgainstBlastConstants: true, pinnedMatches: pinned ? pinned.toLowerCase() === sha256 : "not checked" };
  if (m.home && !process.argv.includes("--offline")) report.seal = await checkSeal(m.home, sha256, XLAYER_RPCS);
  let files = 0, bytes = 0, roots = 0, accepted = 0, segs = 0;
  for (const f of m.files) {
    bytes += (await readVerified(src, m, f.path)).length;
    files++;
  }
  for (const set of m.claimSets) {
    for (const s of set.segments) {
      const file = await readVerified(src, m, s.path);
      bytes += file.length;
      files++;
      segs++;
      const { h, records } = segmentRecords(file);
      if (records.some((r) => treeIndexOf(r.account, set.partition.bits) !== s.tree)) throw new Error(`${s.path}: an account is in the wrong tree`);
      const root = bytesToHex(buildStandardTree(records.map(blastLeafOf)).root);
      if (root === s.root.toLowerCase() && h.root === root && records.length === s.leaves) roots++;
      if (!process.argv.includes("--offline") && (await rootAccepted(set.contract, root as Hex))) accepted++;
      process.stderr.write(`\r${segs} trees checked`);
    }
    for (const r of set.redeemerIndex ?? []) {
      const file = await readVerified(src, m, r.path);
      bytes += file.length;
      files++;
      decodeRedeemerBody(new Uint8Array(gunzipSync(file.subarray(8), { maxOutputLength: 64 * 1024 * 1024 })), new DataView(file.buffer, file.byteOffset).getUint32(4));
    }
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
    const tree = buildStandardTree(records.map(blastLeafOf));
    const leaf = blastLeafOf(r);
    const proof = proofFor(tree, nodeIndexOf(tree, leaf));
    if (bytesToHex(rootFromProof(leaf, proof)) !== seg.root.toLowerCase()) throw new Error("proof does not reach the manifest root");
    out.push({ set, account, eth: r.a, usd: r.b, redeemers: r.list.map(bytesToHex), proof: proof.map(bytesToHex), root: seg.root });
  }
  return out;
}

async function lookup() {
  const account = (process.argv[3] ?? "").toLowerCase() as Hex;
  if (!/^0x[0-9a-f]{40}$/.test(account)) throw new Error("usage: afterlight lookup <0xaddress> [--dir D | --container C] [--from SENDER]");
  const src = await source();
  const { manifest: m } = await loadManifest(src);
  assertCompleteBlastPackage(m.claimSets);
  const from = (arg("from") ?? account) as Hex;
  const found = await find(src, m, account);
  if (!found.length) console.log(`${account}: no entry in this package`);
  for (const f of found) {
    const data = encodeFunctionData({ abi: BLAST_EXIT_ABI, functionName: "claim", args: [f.account, f.eth, f.usd, f.redeemers, f.proof, f.root] });
    const claimed = decodeFunctionResult({ abi: BLAST_EXIT_ABI, functionName: "claimed", data: await ethCall(f.set.contract, encodeFunctionData({ abi: BLAST_EXIT_ABI, functionName: "claimed", args: [account] })) });
    let simulation = "skipped: already claimed";
    if (!claimed) {
      try {
        await ethCall(f.set.contract, data, from);
        simulation = `ok: Ethereum would pay ${f.eth} wei ETH and ${f.usd} wei DAI to ${from}`;
      } catch (e) {
        const d = (e as { data?: Hex }).data;
        simulation = `reverted: ${d ? decodeErrorResult({ abi: BLAST_EXIT_ABI, data: d }).errorName : (e as Error).message}`;
      }
    }
    console.log(JSON.stringify({
      claimSet: f.set.label, account, entitlement: { ethWei: f.eth.toString(), daiWei: f.usd.toString() }, claimed,
      remaining: claimed ? { ethWei: "0", daiWei: "0" } : { ethWei: f.eth.toString(), daiWei: f.usd.toString() },
      whoCanSend: [account, ...f.redeemers], root: f.root, rootAcceptedOnEthereum: await rootAccepted(f.set.contract, f.root), simulation,
      unsignedTransaction: { chainId: 1, to: f.set.contract, value: "0", data },
    }, null, 1));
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
    console.log(JSON.stringify({ depositCount: p.depositCount, destination: p.destinationAddress, amount: p.amount, claimed: b.claimed,
      localExitRootOnEthereum: b.localExitRootOnEthereum, rollupExitRootRebuiltFromEthereum: b.rollupExitRoot, globalExitRootKnown: b.gerKnown, simulation,
      unsignedTransaction: { chainId: 1, to: b.to, value: "0", data: b.data } }, null, 1));
  }
}

const cmd = process.argv[2];
const run = { verify, lookup, fetch: fetchPackage, "zkevm-preserve": zkevmPreserve, "zkevm-claim": zkevmClaim }[cmd as "verify"];
if (!run) {
  console.log(`afterlight verify [--dir D | --container 0x… [--block 0x…]] [--pinned 0x…] [--offline]
afterlight lookup <0xaddress> [--dir D | --container 0x…] [--from 0xSENDER]
afterlight fetch --container 0x… --out DIR
Lifeboat (no SiteRegistry, container, name or gateway): use --seal 0x… or --processor 0x… [--circuit 1] instead of --container
afterlight zkevm-preserve <0xaddress> [--out FILE]   (asks Polygon's claimer API once, checks against Ethereum)
afterlight zkevm-claim <FILE>                          (Ethereum only; never contacts Polygon)
Add --show-hosts to print every host contacted. Env: ETH_RPC, XLAYER_RPC (comma-separated)`);
  process.exit(cmd ? 1 : 0);
}
run().catch((e) => {
  console.error(String((e as Error).message ?? e));
  process.exit(1);
});
