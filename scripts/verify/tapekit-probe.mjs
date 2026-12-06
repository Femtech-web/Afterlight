// Read a DeWEB file on X Layer through TapeKit's own kernel (name resolution, operator agreement, SHA-256).
import { createKernel, createMemoryCache } from "../../third_party/tapekit-kernel/src/index.js";
import { XLAYER_MAINNET } from "../../third_party/tapekit-kernel/src/config.js";

const name = process.argv[2] ?? "15.2.272.tape";
const path = process.argv[3] ?? "index.html";
const kernel = createKernel({ network: XLAYER_MAINNET, cache: createMemoryCache() });
const t0 = Date.now();
const res = await kernel.resolve(name);
const site = await kernel.openSite(res);
const file = await site.get(path);
console.log(JSON.stringify({ name: res.name, status: res.status, block: res.block, container: res.container, holder: res.holder, paidUntil: res.paidUntil, storesOk: res.stores?.ok,
  path: file?.path, size: file?.size, verified: file?.verified, fileStatus: file?.status, sha256: file?.sha256, ms: Date.now() - t0 }, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
