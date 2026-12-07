import { decodeAbiParameters, encodeFunctionData, decodeFunctionResult } from "viem";
import { type Bytes, concat, hexToBytes, sha256Hex } from "@afterlight/core";
import { type RpcPool, withIntegrity } from "./rpc.ts";
import { RANGE_BYTES, SITE_REGISTRY_ABI, XLAYER } from "./xlayer.ts";

export interface FileInfo {
  size: number;
  contentType: string;
  sha256: `0x${string}`;
  updatedAt: number;
  chunkCount: number;
}

export async function fileInfo(rpc: RpcPool, container: string, path: string, block = "latest"): Promise<FileInfo> {
  const [res] = await rpc.batch([{ to: XLAYER.siteRegistry, data: encodeFunctionData({ abi: SITE_REGISTRY_ABI, functionName: "fileInfo", args: [container as `0x${string}`, path] }), block }]);
  const [size, contentType, sha, updatedAt, chunkCount] = decodeFunctionResult({ abi: SITE_REGISTRY_ABI, functionName: "fileInfo", data: res as `0x${string}` });
  return { size, contentType, sha256: sha, updatedAt: Number(updatedAt), chunkCount: Number(chunkCount) };
}

// Reads a whole file with batched readRange calls pinned to one block, and refuses bytes that do not hash to
// `expectSha`. Wrong bytes from one provider trigger a retry through each provider on its own.
export async function readFile(rpc: RpcPool, container: string, path: string, size: number, expectSha: `0x${string}`, block = "latest"): Promise<Bytes> {
  const calls: { to: string; block: string; data: `0x${string}` }[] = [];
  for (let off = 0; off < size; off += RANGE_BYTES) {
    calls.push({ to: XLAYER.siteRegistry, block, data: encodeFunctionData({ abi: SITE_REGISTRY_ABI, functionName: "readRange", args: [container as `0x${string}`, path, BigInt(off), BigInt(RANGE_BYTES)] }) });
  }
  const once = async (only?: string) => {
    const parts = (await rpc.batch(calls, only ? { only } : undefined)).map((r) => hexToBytes(decodeAbiParameters([{ type: "bytes" }], r as `0x${string}`)[0]));
    const bytes = concat(...parts);
    if (bytes.length !== size) throw new Error(`integrity: ${path}: read ${bytes.length} bytes, expected ${size}`);
    const got = sha256Hex(bytes);
    if (got !== expectSha.toLowerCase()) throw new Error(`integrity: ${path}: SHA-256 ${got} does not match ${expectSha}`);
    return bytes;
  };
  return withIntegrity(rpc, once, (e) => String((e as Error).message).startsWith("integrity:"));
}
