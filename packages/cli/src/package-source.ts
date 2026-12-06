// Where package files come from: a local folder, or X Layer directly (SiteRegistry readRange, any RPC).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { decodeFunctionResult, encodeFunctionData } from "viem";
import { canonicalJson, concat, hexToBytes, sha256Hex, type PackageManifest } from "@afterlight/core";

export interface PackageSource {
  label: string;
  read(path: string): Promise<Uint8Array>;
}

export function folderSource(dir: string): PackageSource {
  return { label: `folder ${dir}`, read: async (p) => new Uint8Array(readFileSync(join(dir, p))) };
}

const REGISTRY = "0xd6EFb7adCc9c83dC4924Ad56f6a8E4e969b9ADB6";
const RANGE = 96 * 1024;
const ABI = [
  { type: "function", name: "fileInfo", stateMutability: "view", inputs: [{ type: "address" }, { type: "string" }], outputs: [{ type: "uint32" }, { type: "string" }, { type: "bytes32" }, { type: "uint40" }, { type: "uint256" }] },
  { type: "function", name: "readRange", stateMutability: "view", inputs: [{ type: "address" }, { type: "string" }, { type: "uint256" }, { type: "uint256" }], outputs: [{ type: "bytes" }] },
] as const;

export async function rpcCall(urls: string[], method: string, params: unknown[]): Promise<any> {
  let last: unknown;
  for (const url of urls) {
    try {
      const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
      const j: any = await r.json();
      if (j.error) throw Object.assign(new Error(j.error.message), { data: j.error.data });
      return j.result;
    } catch (e) {
      if ((e as { data?: unknown }).data) throw e;
      last = e;
    }
  }
  throw new Error(`RPC failed (${urls.join(", ")}): ${String(last)}`);
}

const ACCEPTED_STORE_IMPL = "0xa85c4143d1d4a77f54b8e4ecc9e6d1418afea45f";
const IMPL_SLOT = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";

export function xlayerSource(container: `0x${string}`, rpcs: string[], block?: string): PackageSource {
  const tag = block ?? "latest";
  let storeOk: Promise<void> | null = null;
  const checkStore = () => (storeOk ??= rpcCall(rpcs, "eth_getStorageAt", [REGISTRY, IMPL_SLOT, tag]).then((w: string) => {
    if (`0x${w.slice(26)}`.toLowerCase() !== ACCEPTED_STORE_IMPL) throw new Error(`SiteRegistry implementation is 0x${w.slice(26)}, not the accepted ${ACCEPTED_STORE_IMPL}; refusing to read`);
  }));
  return {
    label: `X Layer container ${container} via ${rpcs.join(", ")}${block ? ` at block ${parseInt(block, 16)}` : ""}`,
    async read(path) {
      await checkStore();
      const info = decodeFunctionResult({ abi: ABI, functionName: "fileInfo", data: await rpcCall(rpcs, "eth_call", [{ to: REGISTRY, data: encodeFunctionData({ abi: ABI, functionName: "fileInfo", args: [container, path] }) }, tag]) });
      if (!info[4]) throw new Error(`${path} is not on X Layer`);
      const parts: Uint8Array[] = [];
      for (let off = 0; off < info[0]; off += RANGE) {
        const ret = await rpcCall(rpcs, "eth_call", [{ to: REGISTRY, data: encodeFunctionData({ abi: ABI, functionName: "readRange", args: [container, path, BigInt(off), BigInt(RANGE)] }) }, tag]);
        parts.push(hexToBytes(decodeFunctionResult({ abi: ABI, functionName: "readRange", data: ret })));
      }
      const bytes = concat(...parts);
      if (sha256Hex(bytes) !== info[2].toLowerCase()) throw new Error(`${path}: bytes do not match SiteRegistry's declared SHA-256`);
      return bytes;
    },
  };
}

export async function loadManifest(src: PackageSource): Promise<{ manifest: PackageManifest; sha256: `0x${string}` }> {
  const b = await src.read("afterlight.json");
  const manifest = JSON.parse(new TextDecoder().decode(b)) as PackageManifest;
  if (canonicalJson(manifest) !== new TextDecoder().decode(b)) throw new Error("manifest is not in canonical form");
  return { manifest, sha256: sha256Hex(b) };
}
