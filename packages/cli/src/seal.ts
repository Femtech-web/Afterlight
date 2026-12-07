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

export async function readSeal(rpcs: string[], seal: string, tries = 1): Promise<SealPins | null> {
  const code = hexToBytes(await rpcCall(rpcs, "eth_getCode", [seal, "latest"], tries));
  for (const [start, len] of sealCode.refs as [number, number][]) code.fill(0, start, start + len);
  if (bytesToHex(keccak256(code)) !== sealCode.hash) return null;
  const call = (data: string) => rpcCall(rpcs, "eth_call", [{ to: seal, data }, "latest"], tries) as Promise<string>;
  const [container, processor, circuit, manifest, lifeboat, lifeboatSha] = await Promise.all(
    ["0x90e534a7", "0xce1b1d43", "0x030c9d5c", "0xd408b96c", "0xc3cd0005", "0x8770abb5"].map(call));
  const addr = (w: string) => `0x${w.slice(26)}` as `0x${string}`;
  return {
    seal: seal.toLowerCase() as `0x${string}`, container: addr(container!), processor: addr(processor!), circuitId: BigInt(circuit!),
    manifestSha256: manifest as `0x${string}`, lifeboat: addr(lifeboat!), lifeboatSha256: lifeboatSha as `0x${string}`,
  };
}

// The circuit's holder, read from the processor (its logic is behind a beacon whose owner renounced it).
export async function holderOf(rpcs: string[], processor: string, circuitId: bigint, tries = 1): Promise<`0x${string}`> {
  return `0x${(await rpcCall(rpcs, "eth_call", [{ to: processor, data: `0x6352211e${word(circuitId)}` }, "latest"], tries)).slice(26)}`;
}

// Each node is asked on its own: a lying node can add a wrong candidate but cannot hide the genuine seal. A candidate
// is used only if its Lifeboat and manifest then pass every check.
export async function sealCandidates(rpcs: string[], seal: string | undefined, processor: string | undefined, circuitId: bigint): Promise<{ pins: SealPins[]; reasons: string[] }> {
  const pins: SealPins[] = [], reasons: string[] = [];
  await Promise.all(rpcs.map(async (u) => {
    try {
      const s = seal?.toLowerCase() ?? (await holderOf([u], processor!, circuitId, 4));
      const p = await readSeal([u], s, 4);
      if (!p) return void reasons.push(`${u}: ${s} is not an AfterlightSeal (runtime code differs)`);
      if (processor && p.processor !== processor.toLowerCase()) return void reasons.push(`${u}: ${s} does not belong to this processor`);
      if ((await holderOf([u], p.processor, p.circuitId, 4)) !== p.seal) return void reasons.push(`${u}: ${s} has AfterlightSeal's code but does not hold circuit #${p.circuitId}`);
      if (!pins.some((x) => x.seal === p.seal && x.lifeboat === p.lifeboat && x.lifeboatSha256 === p.lifeboatSha256 && x.manifestSha256 === p.manifestSha256)) pins.push(p);
    } catch (e) {
      reasons.push(`${u}: ${(e as Error).message}`);
    }
  }));
  return { pins, reasons };
}

export async function checkSeal(home: { container: string; processor: string; circuitId: string }, manifestSha256: string, rpcs: string[]) {
  const holder = await holderOf(rpcs, home.processor, BigInt(home.circuitId));
  const pins = await readSeal(rpcs, holder);
  if (!pins) return { holder, sealed: false, reason: "holder is not an AfterlightSeal" };
  const points = pins.container === home.container.toLowerCase() && pins.processor === home.processor.toLowerCase() && pins.circuitId === BigInt(home.circuitId);
  return { holder, sealed: points, pinnedManifest: pins.manifestSha256, pinMatches: points && pins.manifestSha256.toLowerCase() === manifestSha256.toLowerCase(), lifeboat: pins.lifeboat, lifeboatSha256: pins.lifeboatSha256 };
}
