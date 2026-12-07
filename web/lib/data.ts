import {
  type ClaimSet, type LeafRecord, type PackageManifest, bytesToHex, canonicalJson, decodeBody, decodeHeader,
  findRecord, hexToBytes, HEADER_BYTES, rootFromProof, sha256Hex,
} from "@afterlight/core";
import { assertCompleteBlastPackage, assertKnownBlastExit, blastLeafOf, blastTree, decodeRedeemerBody, treeIndexOf } from "@afterlight/blast";
import { recoverFile, type LifeboatEntry } from "@afterlight/engine/lifeboat";
import { fromMirrors } from "@afterlight/engine/mirror";
import type { RpcPool } from "@afterlight/engine/rpc";
import { readSiteFile, type XLayerSource } from "./xlayer.ts";

// The Lifeboat reads the seal's pinned index of immutable chunk contracts with eth_getCode; the site store is not used.
export interface LifeboatSource { kind: "lifeboat"; seal: string; rpc: RpcPool; entries: Map<string, LifeboatEntry>; manifestSha256: string; why?: string }
export type Source = { kind: "origin" } | ({ kind: "xlayer" } & XLayerSource) | LifeboatSource;

export interface Loaded {
  manifest: PackageManifest;
  manifestSha256: `0x${string}`;
  source: Source;
  /** Another way to get a file (X Layer directly, then the Lifeboat) when the primary source fails or serves wrong bytes. */
  fallback?: (path: string, sha: `0x${string}`) => Promise<Uint8Array>;
}

export interface Claim {
  set: ClaimSet;
  record: LeafRecord;
  leaf: `0x${string}`;
  proof: `0x${string}`[];
  root: `0x${string}`;
  tree: number;
  leaves: number;
  verifiedLocally: boolean;
}

const MAX_DECOMPRESSED = 64 * 1024 * 1024;

export async function gunzip(b: Uint8Array): Promise<Uint8Array> {
  const reader = new Blob([b.slice()]).stream().pipeThrough(new DecompressionStream("gzip")).getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > MAX_DECOMPRESSED) throw new Error("decompressed data exceeds 64 MiB");
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

async function fetchBytes(source: Source, path: string): Promise<Uint8Array> {
  if (source.kind === "xlayer") return readSiteFile(source, path);
  if (source.kind === "lifeboat") {
    const e = source.entries.get(path);
    if (!e) throw new Error(`${path} is not in the Lifeboat index`);
    return recoverFile(source.rpc, e);
  }
  const r = await fetch(path, { cache: "no-store" });
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return new Uint8Array(await r.arrayBuffer());
}

const verified = new Map<string, Promise<Uint8Array>>();

// Copies of the package folder elsewhere (URL parameter `mirror`, or saved in this browser); tried first, used only
// for bytes that match the manifest.
export const mirrors: string[] = [];

// A persistent cache keyed by SHA-256, so an interrupted or repeated session does not download again. Cached bytes are
// re-hashed before use; the cache is optional (private windows and file:// pages may not have one).
const CACHE = "afterlight-verified-v1";
async function cacheGet(sha: string): Promise<Uint8Array | null> {
  try {
    const r = await (await caches.open(CACHE)).match(`https://cache.afterlight.invalid/${sha}`);
    return r ? new Uint8Array(await r.arrayBuffer()) : null;
  } catch {
    return null;
  }
}
async function cachePut(sha: string, b: Uint8Array): Promise<void> {
  try {
    await (await caches.open(CACHE)).put(`https://cache.afterlight.invalid/${sha}`, new Response(b.slice()));
  } catch {}
}

// Every file is checked against the SHA-256 the manifest lists before it is used. If the primary source cannot give
// matching bytes, the fallback (X Layer directly, then the Lifeboat) is tried before giving up.
export function getFile(l: Loaded, path: string, sha: `0x${string}`): Promise<Uint8Array> {
  const key = `${path}@${sha}`;
  const want = sha.toLowerCase();
  if (!verified.has(key)) {
    const p = (async () => {
      const cached = await cacheGet(want);
      if (cached && sha256Hex(cached) === want) return cached;
      let b: Uint8Array | null = mirrors.length ? await fromMirrors(mirrors, path, want) : null;
      if (b) {
        void cachePut(want, b);
        return b;
      }
      b = await fetchBytes(l.source, path).catch(() => null);
      if (!b || sha256Hex(b) !== want) {
        if (!l.fallback) throw new Error(`${path} ${b ? "does not match the manifest" : "could not be retrieved"}`);
        b = await l.fallback(path, sha);
        if (sha256Hex(b) !== want) throw new Error(`${path} does not match the manifest from any source`);
      }
      void cachePut(want, b);
      return b;
    })();
    verified.set(key, p);
    p.catch(() => verified.delete(key));
  }
  return verified.get(key)!;
}

export async function loadManifest(source: Source): Promise<Loaded> {
  const b = await fetchBytes(source, "afterlight.json");
  const manifest = JSON.parse(new TextDecoder().decode(b)) as PackageManifest;
  if (canonicalJson(manifest) !== new TextDecoder().decode(b)) throw new Error("manifest is not in canonical form");
  if (manifest.format !== "afterlight-package/1") throw new Error("unknown package format");
  manifest.claimSets.forEach((s) => assertKnownBlastExit(s.contract));
  assertCompleteBlastPackage(manifest.claimSets);
  if (source.kind === "lifeboat") {
    if (sha256Hex(b) !== source.manifestSha256.toLowerCase()) throw new Error("Lifeboat manifest differs from the seal's pin");
    const listed = [...manifest.files.map((f) => f.path), ...manifest.claimSets.flatMap((c) => [...c.segments, ...(c.redeemerIndex ?? [])].map((f) => f.path)), "afterlight.json"];
    if (listed.length !== source.entries.size || listed.some((p) => !source.entries.has(p))) throw new Error("Lifeboat index and manifest list different files");
  }
  return { manifest, manifestSha256: sha256Hex(b), source };
}

const trees = new Map<string, Promise<{ records: LeafRecord[]; root: `0x${string}` }>>();

async function loadTree(l: Loaded, set: ClaimSet, index: number) {
  const seg = set.segments.find((s) => s.tree === index);
  if (!seg) throw new Error(`no segment for tree ${index}`);
  const key = `${set.id}/${index}`;
  if (!trees.has(key)) {
    trees.set(key, (async () => {
      const file = await getFile(l, seg.path, seg.sha256);
      const h = decodeHeader(file);
      if (h.root !== seg.root.toLowerCase() || h.leafCount !== seg.leaves) throw new Error(`${seg.path}: header disagrees with manifest`);
      const records = decodeBody(await gunzip(file.subarray(HEADER_BYTES)), h.leafCount, h.rawLength);
      if (records.some((r) => treeIndexOf(r.account, set.partition.bits) !== index)) throw new Error(`${seg.path}: an account is in the wrong tree`);
      const { root } = await blastTree(records);
      if (root !== h.root) throw new Error(`${seg.path}: rebuilt root ${root} is not the root it claims`);
      return { records, root };
    })());
  }
  return trees.get(key)!;
}

export async function findClaims(l: Loaded, account: `0x${string}`): Promise<Claim[]> {
  const acc = hexToBytes(account);
  const out: Claim[] = [];
  for (const set of l.manifest.claimSets) {
    const t = treeIndexOf(acc, set.partition.bits);
    const { records, root } = await loadTree(l, set, t);
    const record = findRecord(records, acc);
    if (!record) continue;
    const { proof } = await blastTree(records, records.indexOf(record));
    out.push({
      set, record, leaf: bytesToHex(blastLeafOf(record)), proof, root, tree: t, leaves: records.length,
      verifiedLocally: bytesToHex(rootFromProof(blastLeafOf(record), proof.map(hexToBytes))) === root,
    });
  }
  return out;
}

export async function accountsRedeemableBy(l: Loaded, redeemer: `0x${string}`): Promise<{ set: ClaimSet; accounts: `0x${string}`[] }[]> {
  const r = hexToBytes(redeemer);
  const out = [];
  for (const set of l.manifest.claimSets) {
    const idx = set.redeemerIndex?.find((f) => f.path.endsWith(`redeemers-${(r[0]! >> 4).toString(16)}.afi`));
    if (!idx) continue;
    const file = await getFile(l, idx.path, idx.sha256);
    const count = new DataView(file.buffer, file.byteOffset).getUint32(4);
    const map = decodeRedeemerBody(await gunzip(file.subarray(8)), count);
    const accounts = map.get(redeemer.slice(2).toLowerCase());
    if (accounts?.length) out.push({ set, accounts: accounts.map(bytesToHex) });
  }
  return out;
}

