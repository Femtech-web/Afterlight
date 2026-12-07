import { sha256Hex } from "@afterlight/core";

// Mirrors are copies of the package folder on any static host (a TapeKit gateway, an IPFS or Arweave gateway, a CDN, a
// laptop). They need no trust: bytes are used only if their SHA-256 matches the hash pinned by the seal (manifest or
// Lifeboat index), and a mirror that is slow, missing the file or wrong is skipped. Each extra mirror is independent
// capacity in front of X Layer's nodes.
export async function fromMirrors(mirrors: readonly string[], path: string, sha256: string, fetchImpl: typeof fetch = fetch, timeoutMs = 20_000): Promise<Uint8Array | null> {
  const want = sha256.toLowerCase();
  for (const base of mirrors) {
    try {
      const r = await fetchImpl(`${base.replace(/\/+$/, "")}/${path}`, { signal: AbortSignal.timeout(timeoutMs) });
      if (!r.ok) continue;
      const b = new Uint8Array(await r.arrayBuffer());
      if (sha256Hex(b) === want) return b;
    } catch {}
  }
  return null;
}
