// Afterlight Lifeboat: retrieve a published package straight from the immutable chunk contracts SiteRegistry
// created, without SiteRegistry, the container, the factory, names, gateways or TapeKit. Only eth_getCode is used.
//
// Index (afterlight-lifeboat/1), committed by SHA-256 in the seal and stored in plain data contracts:
//   "ALB1" | u16 fileCount | per file, sorted by path: u16 pathLen | path | u32 size | sha256[32] | u16 n | n × address[20]
// Head data contract: "ALH1" | u8 partCount | partCount × address[20]; the parts concatenate to the index.
// A data contract's runtime code is 0x00 (STOP) followed by its bytes, as in SiteRegistry's chunks, so it never executes.
import { type Bytes, bytesToHex, concat, equal, hexToBytes, sha256Hex } from "@afterlight/core";
import { type RpcPool, withIntegrity } from "./rpc.ts";

export const LIFEBOAT_FORMAT = "afterlight-lifeboat/1";
export const DATA_CONTRACT_MAX = 24_000;
const INDEX_MAGIC = [0x41, 0x4c, 0x42, 0x31];
const HEAD_MAGIC = [0x41, 0x4c, 0x48, 0x31];
const MAX_FILE_CHUNKS = 4096;

export interface LifeboatEntry {
  path: string;
  size: number;
  sha256: `0x${string}`;
  chunks: `0x${string}`[];
}

const PATH_RE = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/;
function checkPath(p: string) {
  if (!PATH_RE.test(p) || p.length > 255 || p.split("/").some((s) => s === "." || s === "..")) throw new Error(`lifeboat: invalid path ${JSON.stringify(p)}`);
}

export function encodeIndex(entries: LifeboatEntry[]): Bytes {
  const sorted = [...entries].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const out: number[] = [...INDEX_MAGIC, sorted.length >> 8, sorted.length & 0xff];
  for (const e of sorted) {
    checkPath(e.path);
    const p = new TextEncoder().encode(e.path);
    out.push(p.length >> 8, p.length & 0xff, ...p);
    out.push((e.size >>> 24) & 0xff, (e.size >>> 16) & 0xff, (e.size >>> 8) & 0xff, e.size & 0xff);
    out.push(...hexToBytes(e.sha256));
    out.push(e.chunks.length >> 8, e.chunks.length & 0xff);
    for (const c of e.chunks) out.push(...hexToBytes(c));
  }
  const bytes = Uint8Array.from(out);
  decodeIndex(bytes);
  return bytes;
}

// Strict: every rule is checked, nothing may trail, and re-encoding must give the same bytes.
export function decodeIndex(b: Bytes): LifeboatEntry[] {
  let o = 0;
  const need = (n: number) => { if (o + n > b.length) throw new Error("lifeboat: index truncated"); };
  const u16 = () => { need(2); const v = (b[o]! << 8) | b[o + 1]!; o += 2; return v; };
  const u32 = () => { need(4); const v = ((b[o]! << 24) | (b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!) >>> 0; o += 4; return v; };
  const take = (n: number) => { need(n); const v = b.subarray(o, o + n); o += n; return v; };
  if (!equal(take(4), Uint8Array.from(INDEX_MAGIC))) throw new Error("lifeboat: not an index");
  const count = u16();
  if (count === 0) throw new Error("lifeboat: empty index");
  const entries: LifeboatEntry[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < count; i++) {
    const path = new TextDecoder("utf-8", { fatal: true }).decode(take(u16()));
    checkPath(path);
    if (entries.length && !(entries[entries.length - 1]!.path < path)) throw new Error("lifeboat: paths not strictly sorted");
    const size = u32();
    const sha256 = bytesToHex(take(32));
    const n = u16();
    if (size === 0 || n === 0 || n > MAX_FILE_CHUNKS || n > size) throw new Error(`lifeboat: ${path}: bad size ${size} or chunk count ${n}`);
    const chunks: `0x${string}`[] = [];
    for (let j = 0; j < n; j++) {
      const a = bytesToHex(take(20));
      if (seen.has(a)) throw new Error(`lifeboat: chunk ${a} listed twice`);
      seen.add(a);
      chunks.push(a);
    }
    entries.push({ path, size, sha256, chunks });
  }
  if (o !== b.length) throw new Error("lifeboat: trailing bytes after index");
  return entries;
}

export function encodeHead(parts: `0x${string}`[]): Bytes {
  if (parts.length === 0 || parts.length > 255) throw new Error("lifeboat: 1..255 parts");
  return concat(Uint8Array.from([...HEAD_MAGIC, parts.length]), ...parts.map((p) => hexToBytes(p)));
}

export function decodeHead(b: Bytes): `0x${string}`[] {
  if (b.length < 5 || !equal(b.subarray(0, 4), Uint8Array.from(HEAD_MAGIC))) throw new Error("lifeboat: not a head");
  const n = b[4]!;
  if (n === 0 || b.length !== 5 + 20 * n) throw new Error("lifeboat: malformed head");
  return Array.from({ length: n }, (_, i) => bytesToHex(b.subarray(5 + 20 * i, 25 + 20 * i)));
}

export function splitParts(index: Bytes, max = DATA_CONTRACT_MAX): Bytes[] {
  const parts: Bytes[] = [];
  for (let o = 0; o < index.length; o += max) parts.push(index.subarray(o, o + max));
  return parts;
}

// Creation code that deploys exactly 0x00 || data: PUSH2 len, DUP1, PUSH1 12, PUSH1 0, CODECOPY, PUSH1 0, RETURN.
export function dataContractInitCode(data: Bytes): `0x${string}` {
  const runtime = concat(Uint8Array.of(0), data);
  if (runtime.length > 24_576) throw new Error("data contract too large");
  const n = runtime.length;
  return bytesToHex(concat(Uint8Array.of(0x61, n >> 8, n & 0xff, 0x80, 0x60, 0x0c, 0x60, 0x00, 0x39, 0x60, 0x00, 0xf3), runtime));
}

// Reads data contracts by eth_getCode. Refuses missing code and code that does not start with STOP.
export async function readDataContracts(rpc: RpcPool, addresses: readonly string[], block = "latest", only?: string): Promise<Bytes[]> {
  const codes = await rpc.batchMethod("eth_getCode", addresses.map((a) => [a, block]), only ? { only } : undefined);
  return codes.map((c, i) => {
    const code = hexToBytes(c);
    if (code.length === 0) throw new Error(`lifeboat: no code at ${addresses[i]} (missing chunk)`);
    if (code[0] !== 0x00 || code.length < 2) throw new Error(`lifeboat: unexpected code at ${addresses[i]} (not a STOP-prefixed data contract)`);
    return code.subarray(1);
  });
}

async function openOnce(rpc: RpcPool, head: string, indexSha256: `0x${string}`, block: string, only?: string): Promise<LifeboatEntry[]> {
  const [h] = await readDataContracts(rpc, [head], block, only);
  const parts = await readDataContracts(rpc, decodeHead(h!), block, only);
  const index = concat(...parts);
  if (sha256Hex(index) !== indexSha256.toLowerCase()) throw new Error(`lifeboat: index SHA-256 ${sha256Hex(index)} does not match the pinned ${indexSha256}`);
  return decodeIndex(index);
}

// As with files: a provider that corrupts the head or the index cannot stop the opening if another one is honest.
export function openLifeboat(rpc: RpcPool, head: string, indexSha256: `0x${string}`, block = "latest"): Promise<LifeboatEntry[]> {
  return withIntegrity(rpc, (only) => openOnce(rpc, head, indexSha256, block, only), lifeboatError);
}

async function recoverOnce(rpc: RpcPool, e: LifeboatEntry, block: string, only?: string): Promise<Bytes> {
  const bytes = concat(...(await readDataContracts(rpc, e.chunks, block, only)));
  if (bytes.length !== e.size) throw new Error(`lifeboat: ${e.path}: ${bytes.length} bytes, expected ${e.size}`);
  if (sha256Hex(bytes) !== e.sha256.toLowerCase()) throw new Error(`lifeboat: ${e.path}: SHA-256 does not match`);
  return bytes;
}

// Wrong bytes from one provider must not stop a recovery that an honest provider can serve (see withIntegrity).
const lifeboatError = (e: unknown) => /lifeboat:/.test(String((e as Error).message));
export function recoverFile(rpc: RpcPool, e: LifeboatEntry, block = "latest"): Promise<Bytes> {
  return withIntegrity(rpc, (only) => recoverOnce(rpc, e, block, only), lifeboatError);
}
