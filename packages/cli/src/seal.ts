// Recognise a genuine AfterlightSeal: runtime code equal to the compiled contract (immutables masked), pointing at the
// package's own container, processor and circuit, and pinning this manifest.
import { bytesToHex, hexToBytes, keccak256 } from "@afterlight/core";
import { rpcCall } from "./package-source.ts";
import sealCode from "./seal-code.json" with { type: "json" };

const word = (n: bigint) => n.toString(16).padStart(64, "0");

export async function checkSeal(home: { container: string; processor: string; circuitId: string }, manifestSha256: string, rpcs: string[]) {
  const call = (to: string, data: string) => rpcCall(rpcs, "eth_call", [{ to, data }, "latest"]) as Promise<string>;
  const holder = `0x${(await call(home.processor, `0x6352211e${word(BigInt(home.circuitId))}`)).slice(26)}`;
  const code = hexToBytes(await rpcCall(rpcs, "eth_getCode", [holder, "latest"]));
  for (const [start, len] of sealCode.refs as [number, number][]) code.fill(0, start, start + len);
  if (bytesToHex(keccak256(code)) !== sealCode.hash) return { holder, sealed: false, reason: "holder is not an AfterlightSeal" };
  const [container, processor, circuit, pin] = await Promise.all(["0x90e534a7", "0xce1b1d43", "0x030c9d5c", "0xd408b96c"].map((s) => call(holder, s)));
  const points = `0x${container!.slice(26)}` === home.container.toLowerCase() && `0x${processor!.slice(26)}` === home.processor.toLowerCase() && BigInt(circuit!) === BigInt(home.circuitId);
  return { holder, sealed: points, pinnedManifest: pin, pinMatches: points && pin!.toLowerCase() === manifestSha256.toLowerCase() };
}
