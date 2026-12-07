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

// Hedged reads: the last node that answered is asked first; if it is silent for HEDGE_MS (or fails), the next node is
// asked too, and the first answer wins. A node that hangs costs about two seconds, not a full timeout per call.
export const RPC_TIMEOUT_MS = 12_000;
const HEDGE_MS = 2_000;
let lastGood = "";
export function ethCall(rpcs: string[], to: string, data: `0x${string}`): Promise<`0x${string}`> {
  const order = rpcs.includes(lastGood) ? [lastGood, ...rpcs.filter((u) => u !== lastGood)] : rpcs;
  const one = async (url: string): Promise<`0x${string}`> => {
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to, data }, "latest"] }), signal: AbortSignal.timeout(RPC_TIMEOUT_MS) });
    const j = await r.json();
    if (j.error) throw new Error(j.error.message);
    return j.result;
  };
  return new Promise((resolve, reject) => {
    let next = 0, running = 0, done = false, last: unknown;
    const launch = () => {
      if (done || next >= order.length) return;
      const url = order[next++]!;
      running++;
      const hedge = setTimeout(launch, HEDGE_MS);
      one(url).then((v) => {
        if (!done) { done = true; lastGood = url; resolve(v); }
      }, (e) => {
        last = e;
        clearTimeout(hedge);
        launch();
      }).finally(() => {
        if (--running === 0 && !done && next >= order.length) reject(new Error(`X Layer RPC failed: ${String(last)}`));
      });
    };
    launch();
  });
}

// The site store implementation TapeKit accepts (TAP-10 Deployments); reads refuse any other.
const ACCEPTED_STORE_IMPL = "a85c4143d1d4a77f54b8e4ecc9e6d1418afea45f";
const IMPL_SLOT = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";
let storeChecked: Promise<void> | null = null;

async function checkStore(s: XLayerSource): Promise<void> {
  storeChecked ??= (async () => {
    const impl = await Promise.any(s.rpcs.map(async (url) => {
      const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getStorageAt", params: [s.registry, IMPL_SLOT, "latest"] }), signal: AbortSignal.timeout(RPC_TIMEOUT_MS) });
      const j = await r.json();
      if (typeof j.result !== "string") throw new Error("no answer");
      return j.result as string;
    })).catch(() => { throw new Error("could not read the site store implementation"); });
    if (!impl.toLowerCase().endsWith(ACCEPTED_STORE_IMPL)) throw new Error("TapeOut's site store has been upgraded to code this app does not recognise; refusing to read");
  })();
  return storeChecked;
}

export async function readSiteFile(s: XLayerSource, path: string): Promise<Uint8Array> {
  await checkStore(s);
  const raw = await ethCall(s.rpcs, s.registry, encodeFunctionData({ abi: ABI, functionName: "fileInfo", args: [s.container, path] }));
  let info;
  try {
    info = decodeFunctionResult({ abi: ABI, functionName: "fileInfo", data: raw });
  } catch {
    throw new Error("TapeOut's site store gave no usable answer");
  }
  const size = info[0];
  if (!info[4]) throw new Error(`${path}: not on X Layer`);
  const parts = await Promise.all(Array.from({ length: Math.ceil(size / RANGE) }, async (_, i) => {
    const ret = await ethCall(s.rpcs, s.registry, encodeFunctionData({ abi: ABI, functionName: "readRange", args: [s.container, path, BigInt(i * RANGE), BigInt(RANGE)] }));
    return hexToBytes(decodeFunctionResult({ abi: ABI, functionName: "readRange", data: ret }));
  }));
  return concat(...parts);
}
