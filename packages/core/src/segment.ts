import { type Bytes, compare, bytesToHex, hexToBytes } from "./bytes.ts";
import { Reader, Writer } from "./varint.ts";

// Afterlight segment (.afs): one Merkle tree's leaf records, sorted by account address.
//   0  "AFS1"            4  codec (1 = gzip)   5  layout (1 = sorted columns, prefix-delta addresses)
//   6  schema (1 = address, uint256, uint256, address[])   7  reserved
//   8  leafCount u32 BE  12 rawLength u32 BE   16 root (32 bytes)   48 body
export const SEGMENT_MAGIC = [0x41, 0x46, 0x53, 0x31];
export const HEADER_BYTES = 48;
export const CODEC_GZIP = 1;
export const LAYOUT_SORTED_COLUMNS = 1;
export const SCHEMA_ADDR_U256_U256_ADDRS = 1;

export interface LeafRecord {
  account: Bytes;
  a: bigint;
  b: bigint;
  list: Bytes[];
}

export interface SegmentHeader {
  codec: number;
  layout: number;
  schema: number;
  leafCount: number;
  rawLength: number;
  root: `0x${string}`;
}

export function encodeBody(records: LeafRecord[]): Bytes {
  const rs = [...records].sort((x, y) => compare(x.account, y.account));
  const w = new Writer();
  let prev: Bytes | null = null;
  for (const r of rs) {
    if (r.account.length !== 20) throw new Error("account must be 20 bytes");
    if (prev) {
      if (compare(prev, r.account) === 0) throw new Error(`duplicate account ${bytesToHex(r.account)}`);
      let k = 0;
      while (k < 20 && r.account[k] === prev[k]) k++;
      w.u8(k);
      w.bytes(r.account.subarray(k));
    } else w.bytes(r.account);
    prev = r.account;
  }
  for (const r of rs) w.uvarint(r.a);
  for (const r of rs) w.uvarint(r.b);
  for (const r of rs) w.uvarint(BigInt(r.list.length));
  for (const r of rs) for (const x of r.list) {
    if (x.length !== 20) throw new Error("list entry must be 20 bytes");
    w.bytes(x);
  }
  return w.finish();
}

export function decodeBody(body: Bytes, leafCount: number, rawLength?: number): LeafRecord[] {
  if (leafCount < 1) throw new Error("segment has no leaves");
  if (rawLength !== undefined && body.length !== rawLength) throw new Error("decompressed length differs from rawLength");
  const rd = new Reader(body);
  const accounts: Bytes[] = [];
  let prev: Bytes | null = null;
  for (let i = 0; i < leafCount; i++) {
    let acc: Bytes;
    if (prev) {
      const k = rd.u8();
      if (k > 19) throw new Error("bad prefix length");
      acc = new Uint8Array(20);
      acc.set(prev.subarray(0, k));
      acc.set(rd.bytes(20 - k), k);
      if (compare(prev, acc) >= 0) throw new Error("accounts not strictly ascending");
      if (acc[k] === prev[k]) throw new Error("prefix length is not the longest shared prefix");
    } else acc = rd.bytes(20).slice();
    accounts.push(acc);
    prev = acc;
  }
  const a = accounts.map(() => rd.uvarint());
  const b = accounts.map(() => rd.uvarint());
  const n = accounts.map(() => Number(rd.uvarint()));
  const out = accounts.map((account, i) => ({ account, a: a[i]!, b: b[i]!, list: Array.from({ length: n[i]! }, () => rd.bytes(20).slice()) }));
  if (rd.remaining !== 0) throw new Error("trailing bytes in segment body");
  return out;
}

export function encodeHeader(h: SegmentHeader): Bytes {
  const out = new Uint8Array(HEADER_BYTES);
  out.set(SEGMENT_MAGIC, 0);
  out[4] = h.codec;
  out[5] = h.layout;
  out[6] = h.schema;
  const dv = new DataView(out.buffer);
  dv.setUint32(8, h.leafCount);
  dv.setUint32(12, h.rawLength);
  out.set(hexToBytes(h.root), 16);
  return out;
}

export function decodeHeader(b: Bytes): SegmentHeader {
  if (b.length < HEADER_BYTES || SEGMENT_MAGIC.some((m, i) => b[i] !== m)) throw new Error("not an Afterlight segment");
  const dv = new DataView(b.buffer, b.byteOffset, HEADER_BYTES);
  const h = { codec: b[4]!, layout: b[5]!, schema: b[6]!, leafCount: dv.getUint32(8), rawLength: dv.getUint32(12), root: bytesToHex(b.subarray(16, 48)) };
  if (h.codec !== CODEC_GZIP || h.layout !== LAYOUT_SORTED_COLUMNS || h.schema !== SCHEMA_ADDR_U256_U256_ADDRS) throw new Error("unsupported segment encoding");
  return h;
}

export function findRecord(records: LeafRecord[], account: Bytes): LeafRecord | undefined {
  let lo = 0;
  let hi = records.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const c = compare(records[mid]!.account, account);
    if (c === 0) return records[mid];
    if (c < 0) lo = mid + 1;
    else hi = mid - 1;
  }
  return undefined;
}
