// Read-only: the same live DeWEB file (Fusebox's index.html) through SiteRegistry readRange and through its chunk
// contracts (eth_getCode, as the Lifeboat does), on each public X Layer RPC. 5 repetitions each.
import { mkdirSync, writeFileSync } from "node:fs";
import { decodeFunctionResult, encodeFunctionData } from "viem";
import { concat, sha256Hex } from "@afterlight/core";
import { SITE_REGISTRY_ABI, XLAYER, createRpcPool, fileInfo, readDataContracts, readFile } from "@afterlight/engine";

const CONTAINER = "0x7af0647557909b07E0D92C4a8F63396120F8BDB3";
const PATH = "index.html";
const out: Record<string, unknown>[] = [];
for (const url of XLAYER.rpcs) {
  const rpc = createRpcPool([url], { maxBatch: 8 });
  const info = await fileInfo(rpc, CONTAINER, PATH);
  const [ret] = await rpc.batch([{ to: XLAYER.siteRegistry, data: encodeFunctionData({ abi: SITE_REGISTRY_ABI, functionName: "chunksOf", args: [CONTAINER, PATH] }) }]);
  const chunks = decodeFunctionResult({ abi: SITE_REGISTRY_ABI, functionName: "chunksOf", data: ret as `0x${string}` });
  const t = { store: [] as number[], lifeboat: [] as number[] };
  for (let i = 0; i < 5; i++) {
    let t0 = performance.now();
    const a = await readFile(rpc, CONTAINER, PATH, info.size, info.sha256);
    t.store.push(performance.now() - t0);
    t0 = performance.now();
    const b = concat(...(await readDataContracts(rpc, chunks)));
    t.lifeboat.push(performance.now() - t0);
    if (sha256Hex(a) !== info.sha256 || sha256Hex(b) !== info.sha256) throw new Error("hash mismatch");
  }
  const med = (xs: number[]) => [...xs].sort((x, y) => x - y)[2]!;
  out.push({ rpc: url, bytes: info.size, chunks: chunks.length, storeMedianMs: Math.round(med(t.store)), lifeboatMedianMs: Math.round(med(t.lifeboat)), storeKBps: Math.round(info.size / med(t.store)), lifeboatKBps: Math.round(info.size / med(t.lifeboat)) });
  console.log(JSON.stringify(out.at(-1)));
}
mkdirSync("docs/results/lifeboat", { recursive: true });
writeFileSync("docs/results/lifeboat/mainnet-read-bench.json", JSON.stringify({ at: new Date().toISOString(), file: `${CONTAINER}/${PATH}`, results: out }, null, 1));
