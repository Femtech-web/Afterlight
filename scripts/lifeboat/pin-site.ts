// Make any DeWEB site recoverable without SiteRegistry: index its files' chunk contracts, store the index as
// immutable data contracts, read the whole site back through it, and print the site's recovery card.
// The card (head address + index SHA-256) is the root of trust: keep it wherever your users will look.
//   node --import tsx scripts/lifeboat/pin-site.ts --container 0x… --key-file path/to/key.json [--rpc URL]
//   node --import tsx scripts/lifeboat/pin-site.ts --container 0x… --fork            (local fork, impersonated sender)
import { readFileSync } from "node:fs";
import { createPublicClient, createWalletClient, decodeFunctionResult, encodeFunctionData, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sha256Hex } from "@afterlight/core";
import {
  SITE_REGISTRY_ABI, XLAYER, createRpcPool, dataContractInitCode, encodeHead, encodeIndex, fileInfo, openLifeboat, recoverFile,
  splitParts, type LifeboatEntry,
} from "@afterlight/engine";

const opt = (n: string, d?: string) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1]! : d; };
const fork = process.argv.includes("--fork");
const rpcUrl = opt("rpc", fork ? "http://127.0.0.1:8548" : "https://xlayerrpc.okx.com")!;
const container = opt("container") as Hex;
if (!container) throw new Error("--container 0x… is required");
const client = createPublicClient({ transport: http(rpcUrl, { timeout: 120_000 }), cacheTime: 0 });
const account = fork ? null : privateKeyToAccount(JSON.parse(readFileSync(opt("key-file")!, "utf8")).privateKey as Hex);
const sender = (account?.address ?? "0x0000000000000000000000000000000000000b15") as Hex;
const wallet = createWalletClient({ transport: http(rpcUrl, { timeout: 120_000 }) });
if (fork) {
  await client.request({ method: "anvil_impersonateAccount" as never, params: [sender] as never });
  await client.request({ method: "anvil_setBalance" as never, params: [sender, "0xDE0B6B3A7640000"] as never });
}
const pool = createRpcPool([rpcUrl], { maxBatch: 8, timeoutMs: 120_000 });
const read = async <T>(fn: "pathCount" | "pathsRange" | "chunksOf", args: unknown[], block: string) =>
  decodeFunctionResult({ abi: SITE_REGISTRY_ABI, functionName: fn, data: (await pool.batch([{ to: XLAYER.siteRegistry, block, data: encodeFunctionData({ abi: SITE_REGISTRY_ABI, functionName: fn, args: args as never }) }]))[0] as Hex }) as T;

// 1. Index every file at one block; prove each file reassembles from its chunks to SiteRegistry's recorded hash.
// One pinned block on mainnet (its public nodes keep >20,000 blocks of state); "latest" on a local fork, which prunes history.
const head = await client.getBlockNumber();
const block = fork ? "latest" : `0x${head.toString(16)}`;
const paths = await read<string[]>("pathsRange", [container, 0n, await read<bigint>("pathCount", [container], block)], block);
const entries: LifeboatEntry[] = [];
for (const path of paths) {
  const info = await fileInfo(pool, container, path, block);
  const chunks = (await read<string[]>("chunksOf", [container, path], block)).map((a) => a.toLowerCase() as Hex);
  const e = { path, size: info.size, sha256: info.sha256, chunks };
  await recoverFile(pool, e, block);
  entries.push(e);
}
const index = encodeIndex(entries);

// 2. Store the index as data contracts (STOP-prefixed, never executable), then the head that lists them.
let gas = 0n;
const deploy = async (data: Uint8Array) => {
  const hash = await wallet.sendTransaction({ account: account ?? sender, chain: null, data: dataContractInitCode(data) });
  const r = await client.waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (r.status !== "success" || !r.contractAddress) throw new Error(`deployment failed: ${hash}`);
  gas += r.gasUsed;
  return r.contractAddress as Hex;
};
const parts: Hex[] = [];
for (const p of splitParts(index)) parts.push(await deploy(p));
const headAddr = await deploy(encodeHead(parts));

// 3. Read the whole site back through the index alone.
const back = await openLifeboat(pool, headAddr, sha256Hex(index));
for (const e of back) await recoverFile(pool, e);
const card = { site: container, chain: "X Layer (chainId 196)", head: headAddr, indexSha256: sha256Hex(index), files: back.length, bytes: back.reduce((n, e) => n + e.size, 0), indexBytes: index.length, deployGas: gas.toString(), atBlock: Number(head),
  readWith: `node lifeboat.mjs --head ${headAddr} --index-sha ${sha256Hex(index)} --out site --serve` };
console.log(JSON.stringify(card, null, 1));
