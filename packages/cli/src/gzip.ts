// Exactly one gzip member that ends at the end of the input (FORMAT §4, §5). Node's gunzip would silently accept
// trailing bytes and further members, so the member is parsed here and its CRC-32 and length are checked.
import { crc32, inflateRawSync } from "node:zlib";

export function gunzipOne(b: Uint8Array, maxOutputLength: number): Uint8Array {
  if (b.length < 18 || b[0] !== 0x1f || b[1] !== 0x8b || b[2] !== 8) throw new Error("not a gzip member");
  const flg = b[3]!;
  let o = 10;
  if (flg & 4) o += 2 + (b[o]! | (b[o + 1]! << 8));
  if (flg & 8) while (b[o++] !== 0);
  if (flg & 16) while (b[o++] !== 0);
  if (flg & 2) o += 2;
  const r = inflateRawSync(b.subarray(o), { info: true, maxOutputLength }) as unknown as { buffer: Buffer; engine: { bytesWritten: number } };
  const end = o + r.engine.bytesWritten;
  if (end + 8 !== b.length) throw new Error("trailing bytes or a second gzip member after the gzip stream");
  const dv = new DataView(b.buffer, b.byteOffset + end, 8);
  if (dv.getUint32(0, true) !== crc32(r.buffer) || dv.getUint32(4, true) !== r.buffer.length % 2 ** 32) throw new Error("gzip CRC-32 or length mismatch");
  return new Uint8Array(r.buffer);
}
