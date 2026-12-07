import type { EthReader, Hex } from "@afterlight/sdk";
import { readFile } from "node:fs/promises";
import { relative, resolve } from "node:path";
import { crc32, inflateRawSync } from "node:zlib";

// FORMAT.md §3 requires exactly one gzip member; node's gunzip silently concatenates a second one.
export function strictGunzip(gz: Uint8Array, maxBytes: number): Uint8Array {
  if (gz.length < 18 || gz[0] !== 0x1f || gz[1] !== 0x8b || gz[2] !== 8) throw new Error("not a gzip member");
  const flags = gz[3]!;
  if (flags & 0xe0) throw new Error("gzip: reserved flags set");
  let p = 10;
  if (flags & 4) p += 2 + (gz[p]! | (gz[p + 1]! << 8));
  for (const bit of [8, 16]) {
    if (!(flags & bit)) continue;
    const z = gz.indexOf(0, p);
    if (z < 0) throw new Error("gzip: unterminated header field");
    p = z + 1;
  }
  if (flags & 2) p += 2;
  if (p > gz.length - 8) throw new Error("gzip: truncated");
  const { buffer, engine } = inflateRawSync(gz.subarray(p), { info: true, maxOutputLength: maxBytes }) as unknown as { buffer: Buffer; engine: { bytesWritten: number } };
  const end = p + engine.bytesWritten;
  if (end + 8 !== gz.length) throw new Error("gzip: trailing bytes or a second member");
  const dv = new DataView(gz.buffer, gz.byteOffset + end, 8);
  if (dv.getUint32(0, true) !== crc32(buffer) || dv.getUint32(4, true) !== buffer.length >>> 0) throw new Error("gzip: CRC or length mismatch");
  return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.length);
}

export const inflate = async (gz: Uint8Array, maxBytes: number) => strictGunzip(gz, maxBytes);

export function folderReader(dir: string) {
  const root = resolve(dir);
  return async (path: string): Promise<Uint8Array> => {
    const full = resolve(root, path);
    const rel = relative(root, full);
    if (!rel || rel.startsWith("..") || resolve(root, rel) !== full) throw new Error(`${path} escapes the package folder`);
    return new Uint8Array(await readFile(full));
  };
}

export const mapReader = (files: Map<string, Uint8Array>) => async (path: string) => {
  const b = files.get(path);
  if (!b) throw new Error(`${path} not found`);
  return b;
};

export function ethReader(client: {
  getChainId(): Promise<number>;
  call(a: { to: Hex; data: Hex; account?: Hex }): Promise<{ data?: Hex }>;
  getCode(a: { address: Hex }): Promise<Hex | undefined>;
}): EthReader {
  return {
    chainId: () => client.getChainId(),
    getCode: async (address: Hex) => (await client.getCode({ address })) ?? "0x",
    async call(to: Hex, data: Hex, from?: Hex) {
      const r = await client.call({ to, data, account: from });
      return r.data ?? "0x";
    },
  };
}
