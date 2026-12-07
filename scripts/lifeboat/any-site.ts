// Read-only: the Lifeboat applied to an unrelated, live DeWEB site. Lists the site's files, builds the Lifeboat index
// it would pin (nothing is deployed), and rebuilds every file from its chunk contracts with eth_getCode alone,
// checking each against the SHA-256 SiteRegistry recorded for it.
//   node --import tsx scripts/lifeboat/any-site.ts [--container 0x…] [--rpc URL]
import { mkdirSync, writeFileSync } from "node:fs";
import { decodeFunctionResult, encodeFunctionData, type Hex } from "viem";
import { SITE_REGISTRY_ABI, XLAYER, createRpcPool, encodeIndex, fileInfo, recoverFile, splitParts, type LifeboatEntry } from "@afterlight/engine";

const opt = (n: string, d: string) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1]! : d; };
const container = opt("container", "0x7af0647557909b07E0D92C4a8F63396120F8BDB3") as Hex;
const rpc = createRpcPool([opt("rpc", "https://xlayerrpc.okx.com")], { maxBatch: 8 });
const call = async <T>(fn: "pathCount" | "pathsRange" | "chunksOf", args: unknown[]) =>
  decodeFunctionResult({ abi: SITE_REGISTRY_ABI, functionName: fn, data: (await rpc.batch([{ to: XLAYER.siteRegistry, data: encodeFunctionData({ abi: SITE_REGISTRY_ABI, functionName: fn, args: args as never }) }]))[0] as Hex }) as T;

const count = Number(await call<bigint>("pathCount", [container]));
const paths = await call<string[]>("pathsRange", [container, 0n, BigInt(count)]);
const entries: LifeboatEntry[] = [];
const skipped: string[] = [];
for (const path of paths) {
  const info = await fileInfo(rpc, container, path);
  if (!info.chunkCount) { skipped.push(`${path} (no chunks)`); continue; }
  const chunks = (await call<string[]>("chunksOf", [container, path])).map((a) => a.toLowerCase() as Hex);
  entries.push({ path, size: info.size, sha256: info.sha256, chunks });
}
let index: Uint8Array | null = null;
try { index = encodeIndex(entries); } catch (e) { skipped.push(`index: ${(e as Error).message}`); }
const t0 = Date.now();
let ok = 0, bytes = 0;
for (const e of entries) {
  const b = await recoverFile(rpc, e);
  ok++;
  bytes += b.length;
}
const seconds = (Date.now() - t0) / 1000;
const result = {
  at: new Date().toISOString(), container, files: count, recoveredWithoutSiteRegistry: ok, bytes, seconds,
  chunks: entries.reduce((n, e) => n + e.chunks.length, 0), indexBytes: index?.length ?? null, indexDataContracts: index ? splitParts(index).length + 1 : null,
  estimatedIndexDeployGas: index ? index.length * 200 + (splitParts(index).length + 1) * 53_000 : null, skipped,
  note: "Read-only. Nothing was deployed; pinning the index would be the site owner's choice.",
};
mkdirSync("docs/results/lifeboat", { recursive: true });
writeFileSync(`docs/results/lifeboat/any-site-${container.slice(0, 10)}.json`, JSON.stringify(result, null, 1));
console.log(JSON.stringify(result, null, 1));
