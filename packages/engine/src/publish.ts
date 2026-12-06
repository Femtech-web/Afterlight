import { encodeFunctionData, type Account, type Hex, type PublicClient, type WalletClient } from "viem";
import { type Bytes, bytesToHex, equal, sha256Hex } from "@afterlight/core";
import { fileInfo, readFile } from "./read.ts";
import type { RpcPool } from "./rpc.ts";
import { CHUNK_BYTES, MAX_CHUNKS, SITE_REGISTRY_ABI, XLAYER } from "./xlayer.ts";

export interface PublishFile {
  path: string;
  contentType: string;
  bytes: Bytes;
}

export interface PublishOptions {
  container: `0x${string}`;
  account: Account | `0x${string}`;
  wallet: WalletClient;
  client: PublicClient;
  reader: RpcPool;
  window?: number;
  maxFeePerGas?: bigint;
  priorityFee?: bigint;
  gasPerChunk?: bigint;
  receiptTimeoutMs?: number;
  log?: (msg: string) => void;
}

export interface PublishReport {
  files: number;
  skipped: number;
  resumed: number;
  txs: number;
  gasUsed: bigint;
  feeWei: bigint;
  seconds: number;
  replans: number;
}

interface Planned {
  path: string;
  data: Hex;
}

// Work out what is still missing on chain. A file is reused only if its declared SHA-256 and size match and the bytes
// already stored read back identical; anything else is rewritten from its first chunk.
async function plan(files: PublishFile[], o: PublishOptions, report: PublishReport): Promise<Planned[]> {
  const txs: Planned[] = [];
  for (const f of files) {
    const n = Math.max(1, Math.ceil(f.bytes.length / CHUNK_BYTES));
    if (n > MAX_CHUNKS) throw new Error(`${f.path}: ${f.bytes.length} bytes exceeds the ${MAX_CHUNKS}-chunk file limit`);
    const sha = sha256Hex(f.bytes);
    const info = await fileInfo(o.reader, o.container, f.path);
    let from = 0;
    if (info.chunkCount > 0 && info.sha256 === sha && info.contentType === f.contentType && info.chunkCount <= n && info.size === Math.min(f.bytes.length, info.chunkCount * CHUNK_BYTES)) {
      // A stored prefix that does not read back identical is rewritten from its first chunk (putFile replaces it).
      const stored = await readFile(o.reader, o.container, f.path, info.size, sha256Hex(f.bytes.subarray(0, info.size))).catch(() => null);
      if (stored && equal(stored, f.bytes.subarray(0, info.size))) from = info.chunkCount;
    }
    if (from === n) {
      report.skipped++;
      continue;
    }
    if (from > 0) report.resumed++;
    for (let k = from; k < n; k++) {
      const chunk = bytesToHex(f.bytes.subarray(k * CHUNK_BYTES, (k + 1) * CHUNK_BYTES));
      txs.push({
        path: f.path,
        data: k === 0
          ? encodeFunctionData({ abi: SITE_REGISTRY_ABI, functionName: "putFile", args: [o.container, f.path, f.contentType, sha, chunk] })
          : encodeFunctionData({ abi: SITE_REGISTRY_ABI, functionName: "appendChunk", args: [o.container, f.path, BigInt(k), chunk] }),
      });
    }
  }
  return txs;
}

export async function publish(files: PublishFile[], o: PublishOptions): Promise<PublishReport> {
  const log = o.log ?? (() => {});
  const t0 = Date.now();
  const report: PublishReport = { files: files.length, skipped: 0, resumed: 0, txs: 0, gasUsed: 0n, feeWei: 0n, seconds: 0, replans: 0 };
  // Six 5.4M-gas chunks per block stays under an OP Stack block's gas target, so publishing does not raise the base fee.
  const window = o.window ?? 6;
  const from = typeof o.account === "string" ? o.account : o.account.address;
  for (let attempt = 0; attempt < 5; attempt++) {
    const txs = await plan(files, o, report);
    if (!txs.length) break;
    if (attempt > 0) report.replans++;
    log(`attempt ${attempt + 1}: ${txs.length} transactions to send`);
    const base = (await o.client.getBlock()).baseFeePerGas ?? (await o.client.getGasPrice());
    const priorityFee = o.priorityFee ?? 1n;
    const maxFeePerGas = o.maxFeePerGas ?? base * 2n + priorityFee;
    let nonce = await o.client.getTransactionCount({ address: from, blockTag: "pending" });
    const inflight: Promise<boolean>[] = [];
    let failed = false;
    for (const [i, tx] of txs.entries()) {
      if (failed) break;
      const hash = await o.wallet.sendTransaction({
        account: o.account, chain: null, to: XLAYER.siteRegistry, data: tx.data, nonce: nonce++,
        gas: o.gasPerChunk ?? 6_500_000n, maxFeePerGas, maxPriorityFeePerGas: priorityFee,
      });
      inflight.push(o.client.waitForTransactionReceipt({ hash, timeout: o.receiptTimeoutMs ?? 120_000, pollingInterval: 500 }).then((r) => {
        report.txs++;
        report.gasUsed += r.gasUsed;
        report.feeWei += r.gasUsed * r.effectiveGasPrice;
        if (r.status !== "success") { failed = true; log(`reverted: ${tx.path} ${hash}`); }
        if (report.txs % 100 === 0) log(`confirmed ${report.txs} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
        return r.status === "success";
      }, (e) => { failed = true; log(`no receipt for ${tx.path} ${hash}: ${String(e).slice(0, 120)}`); return false; }));
      if (inflight.length >= window) await inflight.shift();
    }
    await Promise.all(inflight);
    if (!failed) break;
  }
  report.seconds = (Date.now() - t0) / 1000;
  if ((await plan(files, o, { ...report })).length) throw new Error("publish incomplete after 5 attempts; rerun to resume");
  return report;
}
