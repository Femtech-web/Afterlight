import { type Bytes, Reader, Writer, bytesToHex, compare } from "@afterlight/core";

// Redeemer index (.afi): which accounts a wallet is approved to claim for, split by the redeemer's first hex digit.
//   "AFI1" | count u32 BE | gzip body: per redeemer (sorted, prefix-delta): address, uvarint n, n accounts.
export const INDEX_MAGIC = [0x41, 0x46, 0x49, 0x31];

export function encodeRedeemerBody(entries: [Bytes, Bytes[]][]): Bytes {
  const sorted = [...entries].sort((x, y) => compare(x[0], y[0]));
  const w = new Writer();
  let prev: Bytes | null = null;
  for (const [r, accounts] of sorted) {
    if (prev) {
      let k = 0;
      while (k < 20 && r[k] === prev[k]) k++;
      w.u8(k);
      w.bytes(r.subarray(k));
    } else w.bytes(r);
    prev = r;
    w.uvarint(BigInt(accounts.length));
    for (const a of [...accounts].sort(compare)) w.bytes(a);
  }
  return w.finish();
}

export function decodeRedeemerBody(body: Bytes, count: number): Map<string, Bytes[]> {
  const rd = new Reader(body);
  const out = new Map<string, Bytes[]>();
  let prev: Bytes | null = null;
  for (let i = 0; i < count; i++) {
    let r: Bytes;
    if (prev) {
      const k = rd.u8();
      r = new Uint8Array(20);
      r.set(prev.subarray(0, k));
      r.set(rd.bytes(20 - k), k);
    } else r = rd.bytes(20).slice();
    prev = r;
    const n = Number(rd.uvarint());
    out.set(bytesToHex(r).slice(2), Array.from({ length: n }, () => rd.bytes(20).slice()));
  }
  if (rd.remaining) throw new Error("trailing bytes in redeemer index");
  return out;
}
