// A published package as adapters see it: the manifest, and files that are only returned after their SHA-256
// matches the manifest. Where the bytes come from (folder, SiteRegistry, Lifeboat, gateway) is the caller's choice.
import { type PackageManifest, canonicalJson, sha256Hex } from "@afterlight/core";

export interface PackageReader {
  manifest: PackageManifest;
  manifestSha256: `0x${string}`;
  read(path: string): Promise<Uint8Array>;
  inflate(gzip: Uint8Array, maxBytes: number): Promise<Uint8Array>;
}

export async function openPackage(
  readRaw: (path: string) => Promise<Uint8Array>,
  inflate: (gzip: Uint8Array, maxBytes: number) => Promise<Uint8Array>,
): Promise<PackageReader> {
  const b = await readRaw("afterlight.json");
  const text = new TextDecoder().decode(b);
  const manifest = JSON.parse(text) as PackageManifest;
  if (canonicalJson(manifest) !== text) throw new Error("manifest is not in canonical form");
  const PATH = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/;
  const listed = new Map<string, string>([
    ...manifest.files.map((f) => [f.path, f.sha256] as [string, string]),
    ...manifest.claimSets.flatMap((s) => [...s.segments, ...(s.redeemerIndex ?? [])].map((f) => [f.path, f.sha256] as [string, string])),
  ]);
  const folded = new Set<string>();
  for (const p of listed.keys()) {
    if (!PATH.test(p) || p === "afterlight.json" || p.split("/").some((x) => x === "." || x === "..")) throw new Error(`unsafe path in manifest: ${p}`);
    if (folded.has(p.toLowerCase())) throw new Error(`two manifest paths differ only in case: ${p}`);
    folded.add(p.toLowerCase());
  }
  return {
    manifest,
    manifestSha256: sha256Hex(b),
    inflate,
    async read(path) {
      const want = listed.get(path);
      if (!want) throw new Error(`${path} is not listed in the manifest`);
      const bytes = await readRaw(path);
      if (sha256Hex(bytes) !== want.toLowerCase()) throw new Error(`${path}: SHA-256 does not match the manifest`);
      return bytes;
    },
  };
}
