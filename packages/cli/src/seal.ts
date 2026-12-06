// Recognise a genuine AfterlightSeal: runtime code equal to the compiled contract (immutables masked). Its pins (container,
// processor, circuit, manifest, Lifeboat) are then trustworthy, because nothing in that code can change them.
import { bytesToHex, hexToBytes, keccak256 } from "@afterlight/core";
import { rpcCall } from "./package-source.ts";
import sealCode from "./seal-code.json" with { type: "json" };

const word = (n: bigint) => n.toString(16).padStart(64, "0");

export interface SealPins {
  seal: `0x${string}`;
  container: `0x${string}`;
  processor: `0x${string}`;
  circuitId: bigint;
  manifestSha256: `0x${string}`;
  lifeboat: `0x${string}`;
  lifeboatSha256: `0x${string}`;
}

export async function readSeal(rpcs: string[], seal: string): Promise<SealPins | null> {
  const code = hexToBytes(await rpcCall(rpcs, "eth_getCode", [seal, "latest"]));
  for (const [start, len] of sealCode.refs as [number, number][]) code.fill(0, start, start + len);
  if (bytesToHex(keccak256(code)) !== sealCode.hash) return null;
  const call = (data: string) => rpcCall(rpcs, "eth_call", [{ to: seal, data }, "latest"]) as Promise<string>;
  const [container, processor, circuit, manifest, lifeboat, lifeboatSha] = await Promise.all(
    ["0x90e534a7", "0xce1b1d43", "0x030c9d5c", "0xd408b96c", "0xc3cd0005", "0x8770abb5"].map(call));
  const addr = (w: string) => `0x${w.slice(26)}` as `0x${string}`;
  return {
    seal: seal.toLowerCase() as `0x${string}`, container: addr(container!), processor: addr(processor!), circuitId: BigInt(circuit!),
    manifestSha256: manifest as `0x${string}`, lifeboat: addr(lifeboat!), lifeboatSha256: lifeboatSha as `0x${string}`,
  };
}

// The circuit's holder, read from the processor (its logic is behind a beacon whose owner renounced it).
export async function holderOf(rpcs: string[], processor: string, circuitId: bigint): Promise<`0x${string}`> {
  return `0x${(await rpcCall(rpcs, "eth_call", [{ to: processor, data: `0x6352211e${word(circuitId)}` }, "latest"])).slice(26)}`;
}

export async function checkSeal(home: { container: string; processor: string; circuitId: string }, manifestSha256: string, rpcs: string[]) {
  const holder = await holderOf(rpcs, home.processor, BigInt(home.circuitId));
  const pins = await readSeal(rpcs, holder);
  if (!pins) return { holder, sealed: false, reason: "holder is not an AfterlightSeal" };
  const points = pins.container === home.container.toLowerCase() && pins.processor === home.processor.toLowerCase() && pins.circuitId === BigInt(home.circuitId);
  return { holder, sealed: points, pinnedManifest: pins.manifestSha256, pinMatches: points && pins.manifestSha256.toLowerCase() === manifestSha256.toLowerCase(), lifeboat: pins.lifeboat, lifeboatSha256: pins.lifeboatSha256 };
}
