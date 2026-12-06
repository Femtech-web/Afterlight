// Publish the built package to an X Layer fork (holder impersonated, nothing leaves this machine), then read every
// file back from the fork and rebuild every root from the read-back bytes.
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { gunzipSync } from "node:zlib";
import { createPublicClient, createWalletClient, http } from "viem";
import { buildStandardTree, bytesToHex, decodeBody, decodeHeader, HEADER_BYTES, sha256Hex } from "@afterlight/core";
import { blastLeafOf } from "@afterlight/blast";
import { createRpcPool, fileInfo, publish, readFile } from "@afterlight/engine";

const FORK = process.env.FORK_RPC ?? "http://127.0.0.1:8547";
const CONTAINER = "0x7af0647557909b07E0D92C4a8F63396120F8BDB3" as const;
const HOLDER = "0xBf385a2A9368cC08EA234FF1965B6a486a6b0b81" as const;
const pkg = process.argv[2] ?? "build/package";
const prefix = process.argv[3] ?? "afterlight-dryrun/";

function walk(d: string): string[] {
  return readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
}
const limit = Number(process.env.LIMIT_FILES ?? 1e9);
const files = walk(join(pkg, "data")).sort().slice(0, limit).map((p) => ({
  path: prefix + relative(pkg, p),
  contentType: "application/octet-stream",
  bytes: new Uint8Array(readFileSync(p)),
}));
const totalBytes = files.reduce((n, f) => n + f.bytes.length, 0);

const transport = http(FORK, { timeout: 120_000 });
const client = createPublicClient({ transport, cacheTime: 0, pollingInterval: 250 });
const wallet = createWalletClient({ transport });
await client.request({ method: "anvil_impersonateAccount" as never, params: [HOLDER] as never });
await client.request({ method: "anvil_setBalance" as never, params: [HOLDER, "0x56BC75E2D63100000"] as never });
const reader = createRpcPool([FORK], { maxBatch: 20, timeoutMs: 120_000 });

const first = await publish(files, { container: CONTAINER, account: HOLDER, wallet, client, reader, window: 6, log: (m) => console.log(m) });
console.log("publish", JSON.stringify(first, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
const again = await publish(files, { container: CONTAINER, account: HOLDER, wallet, client, reader, window: 6 });
console.log("re-run (must send nothing)", JSON.stringify(again, (_, v) => (typeof v === "bigint" ? v.toString() : v)));

const t0 = Date.now();
let roots = 0, segs = 0, readBytes = 0;
for (const f of files) {
  const info = await fileInfo(reader, CONTAINER, f.path);
  const bytes = await readFile(reader, CONTAINER, f.path, info.size, sha256Hex(f.bytes));
  readBytes += bytes.length;
  if (!f.path.endsWith(".afs")) continue;
  segs++;
  const h = decodeHeader(bytes);
  const records = decodeBody(gunzipSync(bytes.subarray(HEADER_BYTES)), h.leafCount);
  if (bytesToHex(buildStandardTree(records.map(blastLeafOf)).root) === h.root) roots++;
}
const result = {
  files: files.length, totalBytes, txs: first.txs, gasUsed: first.gasUsed.toString(), feeOKBat0_02gwei: Number(first.gasUsed) * 0.02e-9,
  publishSeconds: first.seconds, rerunTxs: again.txs, rerunSkipped: again.skipped,
  readBackBytes: readBytes, readBackSeconds: (Date.now() - t0) / 1000, segmentsRootsOk: `${roots}/${segs}`,
};
console.log(JSON.stringify(result));
writeFileSync("docs/results/fork-dry-run.json", JSON.stringify(result, null, 1));
