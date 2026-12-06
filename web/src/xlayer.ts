// Direct reads from TapeOut's SiteRegistry on X Layer, for when no TapeKit shell serves the files.
import { decodeFunctionResult, encodeFunctionData } from "viem";
import { concat, hexToBytes } from "@afterlight/core";

export interface XLayerSource {
  rpcs: string[];
  container: `0x${string}`;
  registry: `0x${string}`;
}

const RANGE = 96 * 1024;
const ABI = [
  { type: "function", name: "fileInfo", stateMutability: "view", inputs: [{ type: "address" }, { type: "string" }],
    outputs: [{ type: "uint32" }, { type: "string" }, { type: "bytes32" }, { type: "uint40" }, { type: "uint256" }] },
  { type: "function", name: "readRange", stateMutability: "view", inputs: [{ type: "address" }, { type: "string" }, { type: "uint256" }, { type: "uint256" }], outputs: [{ type: "bytes" }] },
] as const;

export async function ethCall(rpcs: string[], to: string, data: `0x${string}`): Promise<`0x${string}`> {
  let last: unknown;
  for (const url of rpcs) {
    try {
      const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to, data }, "latest"] }) });
      const j = await r.json();
      if (j.error) throw new Error(j.error.message);
      return j.result;
    } catch (e) {
      last = e;
    }
  }
  throw new Error(`X Layer RPC failed: ${String(last)}`);
}

export async function readSiteFile(s: XLayerSource, path: string): Promise<Uint8Array> {
  const info = decodeFunctionResult({ abi: ABI, functionName: "fileInfo", data: await ethCall(s.rpcs, s.registry, encodeFunctionData({ abi: ABI, functionName: "fileInfo", args: [s.container, path] })) });
  const size = info[0];
  if (!info[4]) throw new Error(`${path}: not on X Layer`);
  const parts = await Promise.all(Array.from({ length: Math.ceil(size / RANGE) }, async (_, i) => {
    const ret = await ethCall(s.rpcs, s.registry, encodeFunctionData({ abi: ABI, functionName: "readRange", args: [s.container, path, BigInt(i * RANGE), BigInt(RANGE)] }));
    return hexToBytes(decodeFunctionResult({ abi: ABI, functionName: "readRange", data: ret }));
  }));
  return concat(...parts);
}
