// Read files of a DeWEB site through TapeKit's vendored kernel. Usage: node tapekit-read.mjs <name> <path> [rpcUrl]
import { createKernel, createMemoryCache } from "../../third_party/tapekit-kernel/src/index.js";
import { XLAYER_MAINNET } from "../../third_party/tapekit-kernel/src/config.js";
const [name, path, rpc] = process.argv.slice(2);
const kernel = createKernel({ network: XLAYER_MAINNET, cache: createMemoryCache(), ...(rpc ? { rpcUrls: [rpc], quorum: 1 } : {}) });
const res = await kernel.resolve(name);
const site = await kernel.openSite(res);
const f = await site.get(path);
console.log(JSON.stringify({ name: res.name, status: res.status, container: res.container, holder: res.holder, paths: site.manifest.paths.length, path: f?.path, size: f?.size, verified: f?.verified, fileStatus: f?.status }, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
