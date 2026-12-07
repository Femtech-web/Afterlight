// Polite JSON-RPC client for the zkEVM benchmarks: sequential, a pause between requests, retries on gateway errors,
// and a ledger of every request so results state exactly what was read.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

export const L2_RPC = process.env.ZKEVM_RPC ?? "https://zkevm-rpc.com/";
export const L1_RPC = process.env.L1_RPC ?? "https://ethereum-rpc.publicnode.com";
export const FINAL_L2_BLOCK = 33_391_890;
export const BRIDGE = "0x2a3DD3EB832aF982ec71669E178424b10Dca2EDe";
export const PAUSE_MS = Number(process.env.PAUSE_MS ?? 400);

export interface Ledger { requests: number; calls: number; retries: number; bytes: number; ms: number }
export const ledger: Record<string, Ledger> = {};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function rpc<T = unknown>(url: string, calls: { method: string; params: unknown[] }[]): Promise<T[]> {
  const host = new URL(url).host;
  const l = (ledger[host] ??= { requests: 0, calls: 0, retries: 0, bytes: 0, ms: 0 });
  const payload = calls.map((c, id) => ({ jsonrpc: "2.0", id, ...c }));
  const body = JSON.stringify(payload.length === 1 ? payload[0] : payload);
  for (let attempt = 0; ; attempt++) {
    await sleep(PAUSE_MS);
    const t0 = performance.now();
    let text = "";
    try {
      const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body });
      text = await r.text();
    } catch (e) { text = String(e); }
    l.requests++; l.ms += performance.now() - t0; l.bytes += text.length;
    if (text.startsWith("[") || text.startsWith("{")) {
      const parsed = JSON.parse(text);
      const arr = (Array.isArray(parsed) ? parsed : [parsed]) as { id: number; result?: T; error?: { message: string } }[];
      const bad = arr.find((x) => x.error);
      if (bad && /rate limit|too many|429/i.test(bad.error!.message) && attempt < 6) { l.retries++; await sleep(5000 * (attempt + 1)); continue; }
      if (bad) throw new Error(`${host}: ${bad.error!.message}`);
      l.calls += calls.length;
      return arr.sort((a, b) => a.id - b.id).map((x) => x.result as T);
    }
    if (attempt >= 6) throw new Error(`${host}: ${text.slice(0, 120)}`);
    l.retries++;
    await sleep(2000 * (attempt + 1));
  }
}

// L2 reads are cached under archive/ (git-ignored) so a re-run does not repeat them.
export async function cached<T>(name: string, f: () => Promise<T>): Promise<T> {
  const path = `archive/research/polygon/bench-cache/${name}.json`;
  if (existsSync(path)) return JSON.parse(readFileSync(path, "utf8")) as T;
  const v = await f();
  mkdirSync("archive/research/polygon/bench-cache", { recursive: true });
  writeFileSync(path, JSON.stringify(v));
  return v;
}

export const one = async <T>(url: string, method: string, params: unknown[]) => (await rpc<T>(url, [{ method, params }]))[0]!;
export const hex = (n: number | bigint) => `0x${n.toString(16)}`;

export function save(name: string, data: unknown): string {
  mkdirSync("docs/results/polygon", { recursive: true });
  const path = `docs/results/polygon/${name}.json`;
  writeFileSync(path, JSON.stringify(data, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 1) + "\n");
  return path;
}
