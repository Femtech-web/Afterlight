// A small JSON-RPC pool: per-request failover across endpoints, timeouts, and batched requests.
export interface RpcPool {
  call<T = unknown>(method: string, params: unknown[]): Promise<T>;
  batch(calls: { to: string; data: string; block?: string }[]): Promise<string[]>;
  batchMethod(method: string, params: unknown[][]): Promise<string[]>;
  readonly urls: string[];
  stats: Record<string, { ok: number; fail: number }>;
}

export function createRpcPool(urls: string[], opts: { timeoutMs?: number; maxBatch?: number; fetchImpl?: typeof fetch } = {}): RpcPool {
  const timeoutMs = opts.timeoutMs ?? 20_000;
  const maxBatch = opts.maxBatch ?? 10;
  const f = opts.fetchImpl ?? fetch;
  const stats: Record<string, { ok: number; fail: number }> = Object.fromEntries(urls.map((u) => [u, { ok: 0, fail: 0 }]));
  let next = 0;

  async function post(url: string, body: unknown): Promise<unknown> {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const r = await f(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: ac.signal });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } finally {
      clearTimeout(t);
    }
  }

  async function withFailover<T>(fn: (url: string) => Promise<T>): Promise<T> {
    let lastErr: unknown;
    for (let i = 0; i < urls.length; i++) {
      const url = urls[(next + i) % urls.length]!;
      try {
        const v = await fn(url);
        stats[url]!.ok++;
        next = (next + i + 1) % urls.length;
        return v;
      } catch (e) {
        stats[url]!.fail++;
        lastErr = e;
      }
    }
    throw new Error(`all RPC endpoints failed: ${String(lastErr)}`);
  }

  return {
    urls,
    stats,
    call<T>(method: string, params: unknown[]) {
      return withFailover(async (url) => {
        const res = (await post(url, { jsonrpc: "2.0", id: 1, method, params })) as { result?: T; error?: { message: string } };
        if (res.error) throw new Error(res.error.message);
        return res.result as T;
      });
    },
    batch(calls) {
      return this.batchMethod("eth_call", calls.map((c) => [{ to: c.to, data: c.data }, c.block ?? "latest"]));
    },
    async batchMethod(method, params) {
      const out: string[] = new Array(params.length);
      for (let i = 0; i < params.length; i += maxBatch) {
        const slice = params.slice(i, i + maxBatch);
        const results = await withFailover(async (url) => {
          const body = slice.map((p, j) => ({ jsonrpc: "2.0", id: j, method, params: p }));
          const res = (await post(url, body)) as { id: number; result?: string; error?: { message: string } }[];
          if (!Array.isArray(res) || res.length !== slice.length) throw new Error("bad batch response");
          const byId = new Map(res.map((r) => [r.id, r]));
          return slice.map((_, j) => {
            const r = byId.get(j);
            if (!r || r.error || typeof r.result !== "string") throw new Error(r?.error?.message ?? "missing result");
            return r.result;
          });
        });
        results.forEach((r, j) => (out[i + j] = r));
      }
      return out;
    },
  };
}
