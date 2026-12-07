// A JSON-RPC pool for public providers that throttle, fail and sometimes lie. "adaptive" (the default) orders
// providers by recent health and latency, benches a failing provider with exponential backoff and jitter (a circuit
// breaker), learns each provider's batch limit, caps requests in flight per provider (backpressure), retries rounds
// with backoff, and lets callers bench a provider that returned wrong data. "legacy" is the original round-robin
// failover, kept for like-for-like benchmarks.
export interface RpcPool {
  call<T = unknown>(method: string, params: unknown[], opts?: { only?: string }): Promise<T>;
  batch(calls: { to: string; data: string; block?: string }[], opts?: { only?: string }): Promise<string[]>;
  batchMethod(method: string, params: unknown[][], opts?: { only?: string }): Promise<string[]>;
  /** Bench a provider that returned data which failed verification. */
  penalize(url: string): void;
  readonly urls: string[];
  /** `replied`: HTTP responses of any status, so a provider that only says "busy" (429) still counts as reachable. */
  stats: Record<string, { ok: number; fail: number; replied: number }>;
}

export interface RpcPoolOptions {
  timeoutMs?: number;
  maxBatch?: number;
  fetchImpl?: typeof fetch;
  strategy?: "adaptive" | "legacy";
  rounds?: number;
  maxInFlight?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

interface Health { fails: number; openUntil: number; latency: number; maxBatch: number; inFlight: number; waiting: (() => void)[] }

export function createRpcPool(urls: string[], opts: RpcPoolOptions = {}): RpcPool {
  const timeoutMs = opts.timeoutMs ?? 20_000;
  const maxBatch = opts.maxBatch ?? 10;
  const f = opts.fetchImpl ?? fetch;
  const adaptive = (opts.strategy ?? "adaptive") === "adaptive";
  const rounds = adaptive ? opts.rounds ?? 3 : 1;
  const maxInFlight = opts.maxInFlight ?? 8;
  const now = opts.now ?? (() => Date.now());
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const stats: Record<string, { ok: number; fail: number; replied: number }> = Object.fromEntries(urls.map((u) => [u, { ok: 0, fail: 0, replied: 0 }]));
  const health: Record<string, Health> = Object.fromEntries(urls.map((u) => [u, { fails: 0, openUntil: 0, latency: 500, maxBatch, inFlight: 0, waiting: [] }]));
  let next = 0;

  async function post(url: string, body: unknown): Promise<unknown> {
    const h = health[url]!;
    if (adaptive && h.inFlight >= maxInFlight) await new Promise<void>((r) => h.waiting.push(r));
    h.inFlight++;
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const r = await f(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: ac.signal });
      stats[url]!.replied++;
      if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), { status: r.status });
      return await r.json();
    } finally {
      clearTimeout(t);
      h.inFlight--;
      h.waiting.shift()?.();
    }
  }

  const bench = (url: string, ms: number) => { health[url]!.openUntil = Math.max(health[url]!.openUntil, now() + ms); };
  function order(): string[] {
    if (!adaptive) return urls.map((_, i) => urls[(next + i) % urls.length]!);
    const t = now();
    return [...urls].sort((a, b) => {
      const ha = health[a]!, hb = health[b]!;
      const oa = ha.openUntil > t, ob = hb.openUntil > t;
      if (oa !== ob) return oa ? 1 : -1;
      return oa ? ha.openUntil - hb.openUntil : ha.latency - hb.latency;
    });
  }

  async function withFailover<T>(fn: (url: string) => Promise<T>, only?: string): Promise<T> {
    let lastErr: unknown;
    for (let round = 0; round < rounds; round++) {
      if (round > 0) await sleep(Math.min(4_000, 250 * 2 ** round) * (0.5 + Math.random()));
      for (const url of only ? [only] : order()) {
        const t0 = now();
        try {
          const v = await fn(url);
          stats[url]!.ok++;
          const h = health[url]!;
          h.fails = 0;
          h.latency = 0.7 * h.latency + 0.3 * (now() - t0);
          next = (urls.indexOf(url) + 1) % urls.length;
          return v;
        } catch (e) {
          stats[url]!.fail++;
          lastErr = e;
          if (adaptive) {
            const h = health[url]!;
            h.fails++;
            bench(url, Math.min(30_000, 500 * 2 ** (h.fails - 1)) * (0.5 + Math.random()));
          }
        }
      }
    }
    throw new Error(`all RPC endpoints failed: ${String(lastErr)}`);
  }

  // A batch is sent in sub-batches no larger than the provider's learned limit; a refused sub-batch halves that limit.
  async function sendBatch(url: string, method: string, slice: unknown[][]): Promise<string[]> {
    const out: string[] = [];
    const h = health[url]!;
    for (let i = 0; i < slice.length; ) {
      const part = slice.slice(i, i + (adaptive ? h.maxBatch : slice.length));
      const body = part.map((p, j) => ({ jsonrpc: "2.0", id: j, method, params: p }));
      let res: { id: number; result?: string; error?: { message: string } }[];
      try {
        res = (await post(url, body)) as typeof res;
        if (!Array.isArray(res) || res.length !== part.length) throw new Error("bad batch response");
      } catch (e) {
        if (adaptive && part.length > 1 && (e as { status?: number }).status !== 429) h.maxBatch = Math.max(1, part.length >> 1);
        throw e;
      }
      const byId = new Map(res.map((r) => [r.id, r]));
      for (let j = 0; j < part.length; j++) {
        const r = byId.get(j);
        if (!r || r.error || typeof r.result !== "string") throw new Error(r?.error?.message ?? "missing result");
        out.push(r.result);
      }
      i += part.length;
    }
    return out;
  }

  return {
    urls,
    stats,
    penalize(url) {
      if (health[url]) bench(url, 300_000);
    },
    call<T>(method: string, params: unknown[], o?: { only?: string }) {
      return withFailover(async (url) => {
        const res = (await post(url, { jsonrpc: "2.0", id: 1, method, params })) as { result?: T; error?: { message: string } };
        if (res.error) throw new Error(res.error.message);
        return res.result as T;
      }, o?.only);
    },
    batch(calls, o) {
      return this.batchMethod("eth_call", calls.map((c) => [{ to: c.to, data: c.data }, c.block ?? "latest"]), o);
    },
    async batchMethod(method, params, o) {
      const send = (slice: unknown[][]) => withFailover((url) => sendBatch(url, method, slice), o?.only);
      // Legacy: a batch refused everywhere is retried in halves, down to single requests.
      const sendSplit = async (slice: unknown[][]): Promise<string[]> => {
        try {
          return await send(slice);
        } catch (e) {
          if (slice.length === 1) throw e;
          const h = slice.length >> 1;
          return [...(await sendSplit(slice.slice(0, h))), ...(await sendSplit(slice.slice(h)))];
        }
      };
      const out: string[] = [];
      for (let i = 0; i < params.length; i += maxBatch) out.push(...(await sendSplit(params.slice(i, i + maxBatch))));
      return out;
    },
  };
}

// Runs `attempt` across the pool; if the result fails verification (`isIntegrity`), asks each provider on its own,
// benching any that return wrong data, then keeps retrying providers that only failed transiently with growing pauses
// for up to `budgetMs`, so an overloaded honest provider costs time rather than the recovery. A provider that never
// replied at all in this pool (unreachable, as opposed to busy) gets two passes, not the whole budget. Fails once no provider is left that might return data
// that passes.
export async function withIntegrity<T>(rpc: RpcPool, attempt: (only?: string) => Promise<T>, isIntegrity: (e: unknown) => boolean, pauseMs = 1_500, budgetMs = 300_000): Promise<T> {
  try {
    return await attempt();
  } catch (first) {
    if (!isIntegrity(first)) throw first;
    const until = Date.now() + budgetMs;
    let retry = rpc.urls;
    for (let pass = 0; retry.length && (pass === 0 || Date.now() < until); pass++) {
      if (pass > 0) await new Promise((r) => setTimeout(r, Math.min(pauseMs * 2 ** (pass - 1), 20_000) * (0.5 + Math.random())));
      const transient: string[] = [];
      for (const url of retry) {
        try {
          return await attempt(url);
        } catch (err) {
          if (isIntegrity(err)) rpc.penalize(url);
          else if (pass < 1 || (rpc.stats[url]?.replied ?? 0) > 0) transient.push(url);
        }
      }
      retry = transient;
    }
    throw first;
  }
}
