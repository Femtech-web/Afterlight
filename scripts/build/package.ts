// Assemble the publishable package: data (from blast-package.ts), app, standalone CLI, instructions, manifest.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { build } from "esbuild";
import { PACKAGE_FORMAT, manifestBytes, sha256Hex, type ClaimSet, type FileEntry, type PackageManifest } from "@afterlight/core";

const out = process.argv[2] ?? "build/package";
const homeFile = process.env.HOME_FILE ?? "deployments/xlayer-home.json";
const home = existsSync(homeFile) ? JSON.parse(readFileSync(homeFile, "utf8")) : undefined;

execFileSync("node", ["scripts/build/seal-code.mjs"], { stdio: "inherit" });
execFileSync("node", ["web/build.mjs", join(out, "index.html"), ...(home ? [homeFile] : [])], { stdio: "inherit" });
await build({
  entryPoints: ["packages/cli/src/main.ts"], bundle: true, platform: "node", format: "esm", target: "node22", minify: false,
  outfile: join(out, "afterlight.mjs"), legalComments: "none",
});
// The developer kit travels with the data: the SDK as one ES module (browsers and Node 22), a working example and the docs.
await build({
  entryPoints: ["packages/sdk/src/index.ts"], bundle: true, platform: "browser", format: "esm", target: "es2022", minify: true,
  outfile: join(out, "sdk/afterlight-sdk.mjs"), legalComments: "none",
});
mkdirSync(join(out, "examples"), { recursive: true });
copyFileSync("examples/wallet-integration.mjs", join(out, "examples/wallet-integration.mjs"));
mkdirSync(join(out, "docs"), { recursive: true });
const docs = readdirSync("docs").filter((f) => f.endsWith(".md")).sort();
for (const d of docs) copyFileSync(join("docs", d), join(out, "docs", d));
copyFileSync("docs/RECOVER.md", join(out, "RECOVER.md"));
copyFileSync("tools/lifeboat.mjs", join(out, "lifeboat.mjs"));
copyFileSync("LICENSE", join(out, "LICENSE"));

const types: Record<string, string> = { "index.html": "text/html; charset=utf-8", "recover.html": "text/html; charset=utf-8", "afterlight.mjs": "text/javascript; charset=utf-8", "lifeboat.mjs": "text/javascript; charset=utf-8", "RECOVER.md": "text/markdown; charset=utf-8", LICENSE: "text/plain; charset=utf-8" };
types["sdk/afterlight-sdk.mjs"] = "text/javascript; charset=utf-8";
types["examples/wallet-integration.mjs"] = "text/javascript; charset=utf-8";
for (const d of docs) types[`docs/${d}`] = "text/markdown; charset=utf-8";
const files: FileEntry[] = Object.entries(types).map(([path, contentType]) => {
  const b = readFileSync(join(out, path));
  return { path, contentType, bytes: b.length, sha256: sha256Hex(b) };
});
let claimSets = (JSON.parse(readFileSync(process.env.CLAIMSETS ?? "build/claimsets.json", "utf8")) as ClaimSet[]).map((s) => ({
  ...s,
  contract: s.contract.toLowerCase() as `0x${string}`,
  implementation: s.implementation.toLowerCase() as `0x${string}`,
  assets: s.assets.map((a) => (a.token ? { ...a, token: a.token.toLowerCase() as `0x${string}` } : a)),
}));
// Rehearsal packages keep only some trees (e.g. REHEARSAL_TREES="blast-balances:54,blast-withdrawals:0"); never used for the real package.
const only = process.env.REHEARSAL_TREES?.split(",").map((s) => s.split(":"));
if (only) claimSets = claimSets.map((s) => ({ ...s, segments: s.segments.filter((g) => only.some(([id, t]) => id === s.id && Number(t) === g.tree)) }));
const manifest: PackageManifest = {
  format: PACKAGE_FORMAT,
  name: "Blast L2 recovery",
  description: "Every record needed to claim from Blast's BlastExit contracts on Ethereum, with a recovery app and verifier. Independent; not affiliated with Blast.",
  source: {
    url: "https://blast.io/claims/",
    retrieved: "2026-12-05",
    rawChecksumsSha256: sha256Hex(readFileSync("archive/raw/blast-2026-12-05/SHA256SUMS")),
    note: "Mirrored from blast.io's public claim files; every tree rebuilds to a root Blast's contract accepts.",
  },
  ...(home ? { home } : {}),
  claimSets,
  files,
};
const bytes = manifestBytes(manifest);
writeFileSync(join(out, "afterlight.json"), bytes);
const all = [...files.map((f) => f.bytes), ...claimSets.flatMap((s) => [...s.segments, ...(s.redeemerIndex ?? [])].map((f) => f.bytes)), bytes.length];
console.log(JSON.stringify({ manifestSha256: sha256Hex(bytes), files: all.length, bytes: all.reduce((a, b) => a + b, 0), home: home?.name ?? null }));
