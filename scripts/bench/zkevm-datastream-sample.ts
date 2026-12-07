// Bounded read of Polygon's zkEVM sequencer datastream (stream.zkevm-rpc.com:6900, the source cdk-erigon RPC nodes
// sync from): header, then N entries from a start entry. Measures throughput and decodes blocks and transactions to
// count bridge calls, so a full download and a selective decode can be extrapolated from real numbers.
import { connect, type Socket } from "node:net";
import { parseTransaction, type Hex } from "viem";
import { bytesToHex } from "@afterlight/core";
import { BRIDGE, save } from "./zkevm-rpc.ts";

const HOST = "stream.zkevm-rpc.com", PORT = 6900;
const FROM = Number(process.env.FROM_ENTRY ?? 120_000_000);
const N = Number(process.env.ENTRIES ?? 50_000);
const u64 = (...v: number[]) => { const b = Buffer.alloc(8 * v.length); v.forEach((x, i) => b.writeBigUInt64BE(BigInt(x), 8 * i)); return b; };

function reader(sock: Socket) {
  let buf = Buffer.alloc(0);
  const waiters: (() => void)[] = [];
  sock.on("data", (d) => { buf = Buffer.concat([buf, d]); waiters.splice(0).forEach((w) => w()); });
  const need = async (n: number) => { while (buf.length < n) await new Promise<void>((r) => waiters.push(r)); };
  return {
    async take(n: number) { await need(n); const out = buf.subarray(0, n); buf = buf.subarray(n); return out; },
    async peek(n: number) { await need(n); return buf.subarray(0, n); },
  };
}

async function result(r: ReturnType<typeof reader>) {
  const h = await r.take(9);
  if (h[0] !== 0xff) throw new Error(`expected result packet, got ${h[0]}`);
  const rest = await r.take(h.readUInt32BE(1) - 9);
  if (h.readUInt32BE(5) !== 0) throw new Error(`datastream error ${h.readUInt32BE(5)}: ${rest}`);
}

// Minimal protobuf: field number -> last varint or bytes value.
function proto(b: Buffer): Map<number, bigint | Buffer> {
  const m = new Map<number, bigint | Buffer>();
  let i = 0;
  const varint = () => { let v = 0n, s = 0n; for (;;) { const x = b[i++]!; v |= BigInt(x & 0x7f) << s; if (!(x & 0x80)) return v; s += 7n; } };
  while (i < b.length) {
    const key = Number(varint()), f = key >> 3, w = key & 7;
    if (w === 0) m.set(f, varint());
    else if (w === 2) { const n = Number(varint()); m.set(f, b.subarray(i, i + n)); i += n; }
    else if (w === 1) i += 8; else if (w === 5) i += 4; else throw new Error(`wire type ${w}`);
  }
  return m;
}

const header = await new Promise<{ totalLength: bigint; totalEntries: bigint }>((resolve, reject) => {
  const s = connect(PORT, HOST, async () => {
    const r = reader(s);
    s.write(Buffer.concat([u64(3, 1)]));
    await result(r);
    const h = await r.take(38);
    s.destroy();
    resolve({ totalLength: h.readBigUInt64BE(22), totalEntries: h.readBigUInt64BE(30) });
  });
  s.on("error", reject);
});

const counts: Record<string, number> = {};
let bytes = 0, txs = 0, bridgeTxs = 0, invalidTxs = 0, undecodable = 0, firstBlock = 0, lastBlock = 0;
const t0 = performance.now();
await new Promise<void>((resolve, reject) => {
  const s = connect(PORT, HOST, async () => {
    const r = reader(s);
    s.write(u64(1, 1, FROM));
    await result(r);
    for (let k = 0; k < N; k++) {
      const h = await r.take(17);
      if (h[0] !== 2) throw new Error(`unexpected packet ${h[0]}`);
      const len = h.readUInt32BE(1), type = h.readUInt32BE(5);
      const data = await r.take(len - 17);
      bytes += len;
      counts[type] = (counts[type] ?? 0) + 1;
      if (type === 2) { const n = Number(proto(data).get(1) ?? 0n); firstBlock ||= n; lastBlock = n; }
      if (type === 3) {
        txs++;
        const p = proto(data);
        if (!p.get(3)) invalidTxs++;
        try {
          const tx = parseTransaction(bytesToHex(p.get(4) as Buffer) as Hex);
          if (tx.to?.toLowerCase() === BRIDGE.toLowerCase()) bridgeTxs++;
        } catch { undecodable++; }
      }
    }
    s.destroy();
    resolve();
  });
  s.on("error", reject);
});
const seconds = (performance.now() - t0) / 1000;
const totalBytes = Number(header.totalLength), totalEntries = Number(header.totalEntries);

const out = {
  what: "bounded read of the zkEVM sequencer datastream, the only complete public copy of L2 blocks after 2025-12-03",
  evidence: "benchmarked", endpoint: `${HOST}:${PORT}`,
  header: { totalLengthBytes: totalBytes, totalEntries },
  sample: { fromEntry: FROM, entries: N, bytes, seconds: +seconds.toFixed(2), mbPerSecond: +(bytes / seconds / 1e6).toFixed(2),
    entryTypes: { batchStart: counts[1] ?? 0, l2Block: counts[2] ?? 0, transaction: counts[3] ?? 0, batchEnd: counts[4] ?? 0, updateGer: counts[5] ?? 0, l2BlockEnd: counts[6] ?? 0, bookmark: counts[176] ?? 0 },
    l2Blocks: [firstBlock, lastBlock], transactions: txs, invalidTransactions: invalidTxs, undecodable, transactionsToBridge: bridgeTxs },
  extrapolation: {
    model: "same throughput for the whole stream, one connection",
    fullDownloadHours: +(totalBytes / (bytes / seconds) / 3600).toFixed(2),
    note: "download only; executing the transactions (cdk-erigon) is a separate, unmeasured cost",
  },
};
console.log(JSON.stringify(out, null, 1));
console.log("saved", save("datastream-sample", out));
