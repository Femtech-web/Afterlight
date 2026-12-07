// The Arweave copies of the sealed package, checked after upload: every file fetched through two gateways under the
// path manifest and compared with the sealed manifest's SHA-256; the archive fetched and compared with its SHA-256;
// then both copies restored into empty folders and verified with X Layer, TapeKit, GitHub and blast.io blocked.
//   node --import tsx scripts/verify/arweave-copy.ts <path manifest id> <archive tx id>
import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { sha256Hex } from "@afterlight/core";

const [manifestId, archiveId] = process.argv.slice(2);
if (!manifestId || !archiveId) throw new Error("usage: arweave-copy.ts <path manifest id> <archive tx id>");
const card = JSON.parse(readFileSync("deployments/xlayer-card.json", "utf8"));
const ARCHIVE_SHA = "0x76b90f96da6687e6651c743a734d060c0f753b4b32e3924843fa5255a92719ce";
const GATEWAYS = process.env.ARWEAVE_GATEWAYS?.split(",") ?? ["https://arweave.net", "https://ar-io.dev"];
const BLOCK = { XLAYER_RPC: "https://xlayer.invalid", AFTERLIGHT_BLOCK: "xlayer.tech,okx.com,drpc.org,tapekit.org,github.com,githubusercontent.com,blast.io" };
const run = promisify(execFile);
const out = "build/arweave-check";
rmSync(out, { recursive: true, force: true });

async function get(url: string): Promise<Uint8Array> {
  for (let i = 0; ; i++) {
    const r = await fetch(url).catch((e) => ({ ok: false, status: String(e) }) as const);
    if (r.ok) return new Uint8Array(await (r as Response).arrayBuffer());
    if (i === 4) throw new Error(`${url}: ${r.status}`);
    await new Promise((s) => setTimeout(s, 2000 * (i + 1)));
  }
}

// The manifest from the copy must be byte-identical to the one the seal pins; its file list drives the rest.
const manifestBytes = await get(`${GATEWAYS[0]}/${manifestId}/afterlight.json`);
const manifestSha = sha256Hex(manifestBytes);
const manifest = JSON.parse(new TextDecoder().decode(manifestBytes));
const files: { path: string; sha256: string }[] = [
  ...manifest.files, ...manifest.claimSets.flatMap((s: { segments: { path: string; sha256: string }[]; redeemerIndex?: { path: string; sha256: string }[] }) => [...s.segments, ...(s.redeemerIndex ?? [])]),
];

const gateways: Record<string, unknown> = {};
for (const gw of GATEWAYS) {
  const t0 = Date.now();
  const bad: string[] = [];
  let bytes = manifestBytes.length;
  const queue = [...files];
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let f = queue.shift(); f; f = queue.shift()) {
      const b = await get(`${gw}/${manifestId}/${f.path}`).catch(() => null);
      if (!b || sha256Hex(b) !== f.sha256.toLowerCase()) { bad.push(f.path); continue; }
      bytes += b.length;
      if (gw === GATEWAYS[0]) { mkdirSync(dirname(join(out, "folder", f.path)), { recursive: true }); writeFileSync(join(out, "folder", f.path), b); }
    }
  }));
  gateways[gw] = { files: files.length + 1, matching: files.length + 1 - bad.length, bad, bytes, seconds: (Date.now() - t0) / 1000 };
}
writeFileSync(join(out, "folder", "afterlight.json"), manifestBytes);

const tar = await get(`${GATEWAYS[0]}/${archiveId}`);
const archive = { bytes: tar.length, sha256: sha256Hex(tar), matches: sha256Hex(tar) === ARCHIVE_SHA };
mkdirSync(join(out, "archive"), { recursive: true });
writeFileSync(join(out, "afterlight-package.tar"), tar);
await run("tar", ["-xf", join(out, "afterlight-package.tar"), "-C", join(out, "archive")]);

// Each restored copy, with every X Layer, TapeKit, GitHub and blast.io host refused: the copy's own CLI checks it
// against the card's manifest and Ethereum, then simulates a real claim.
async function recover(dir: string) {
  const env = { ...process.env, ...BLOCK };
  const cli = join(dir, "afterlight.mjs");
  const vr = await run("node", [cli, "verify", "--dir", dir, "--pinned", card.manifestSha256, "--show-hosts"], { env, maxBuffer: 1 << 26 });
  const lr = await run("node", [cli, "lookup", "0x007fee34d1095c8b6be44a9030bf6305ea366848", "--dir", dir, "--show-hosts"], { env, maxBuffer: 1 << 26 });
  const [v, l] = [JSON.parse(vr.stdout), JSON.parse(lr.stdout)];
  const hosts = { verify: vr.stderr.match(/hosts contacted: (.*)/)?.[1], lookup: lr.stderr.match(/hosts contacted: (.*)/)?.[1] };
  return { pinnedMatches: v.pinnedMatches, rootsRebuilt: v.rootsRebuilt, rootsAcceptedOnEthereum: v.rootsAcceptedOnEthereum, claimSimulation: l.simulation, hosts, ok: v.ok && v.pinnedMatches === true && v.rootsAcceptedOnEthereum === 65 && String(l.simulation).startsWith("ok") };
}
const restored = { folder: await recover(join(out, "folder")), archive: await recover(join(out, "archive")) };

const result = {
  at: new Date().toISOString(), evidence: "observed: Arweave gateways, X Layer blocked for the recovery runs; Ethereum reads real",
  pathManifest: manifestId, archiveTx: archiveId, manifestSha256: manifestSha, manifestIsTheSealedOne: manifestSha === card.manifestSha256.toLowerCase(),
  gateways, archive, restoredWithXLayerBlocked: restored,
};
const ok = result.manifestIsTheSealedOne && archive.matches && Object.values(gateways).every((g) => (g as { bad: string[] }).bad.length === 0) && restored.folder.ok && restored.archive.ok;
console.log(JSON.stringify({ ...result, ok }, null, 1));
