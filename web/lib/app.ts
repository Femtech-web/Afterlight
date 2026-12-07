import type { Hex } from "viem";
import { bytesToHex, hexToBytes, keccak256, sha256Hex } from "@afterlight/core";
import { openLifeboat, recoverFile } from "@afterlight/engine/lifeboat";
import { createRpcPool, type RpcPool } from "@afterlight/engine/rpc";
import { CAPSULE_FORMAT, checkBlastCapsule, type BlastCapsule } from "@afterlight/blast";
import { contractHoldings, preferEthRpc } from "./eth.ts";
import { loadManifest, mirrors, type Claim, type Loaded, type Source } from "./data.ts";
import { RPC_TIMEOUT_MS, readSiteFile } from "./xlayer.ts";

// Set at build time by web/build.mjs: where the package lives on X Layer, and AfterlightSeal's runtime code hash
// (immutables masked) so only a genuine seal is recognised.
interface Home { chainId: number; name: string; container: Hex; processor: Hex; circuitId: string; registry: Hex; rpcs: string[] }
const HOME: Home | null = JSON.parse(process.env.AFTERLIGHT_HOME || "null");
const SEAL_CODE: { hash: string; refs: [number, number][] } = JSON.parse(process.env.AFTERLIGHT_SEAL_CODE || '{"hash":"","refs":[]}');
export const published = HOME !== null;

export function store(k: string, v?: string): string | null {
  try {
    if (v !== undefined) { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); }
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}

// The user's own nodes (URL parameters xrpc/erpc, or saved in this browser) are tried first; their answers are checked
// exactly like any other node's.
let nodesApplied = false;
export function applyOwnNodes() {
  if (nodesApplied) return;
  nodesApplied = true;
  const params = new URLSearchParams(location.search);
  const ownX = params.get("xrpc") ?? store("afterlight.xrpc");
  const ownE = params.get("erpc") ?? store("afterlight.erpc");
  for (const u of (params.get("mirror") ?? store("afterlight.mirror") ?? "").split(",").map((x) => x.trim())) if (/^https?:\/\//.test(u) && !mirrors.includes(u)) mirrors.push(u);
  for (const u of (ownX ?? "").split(",").map((x) => x.trim()).reverse()) if (HOME && /^https?:\/\//.test(u) && !HOME.rpcs.includes(u)) HOME.rpcs.unshift(u);
  if (ownE) preferEthRpc(ownE);
}

function fmt(wei: bigint, decimals: number, places: number): string {
  if (wei === 0n) return "0";
  const base = 10n ** BigInt(decimals);
  const whole = wei / base;
  const frac = (wei % base).toString().padStart(decimals, "0").slice(0, places).replace(/0+$/, "");
  if (whole === 0n && !frac) return `<0.${"0".repeat(places - 1)}1`;
  return `${whole.toLocaleString("en-US")}${frac ? `.${frac}` : ""}`;
}

export const eth = (w: bigint) => fmt(w, 18, 6);
export const dai = (w: bigint) => fmt(w, 18, w < 10n ** 18n ? 4 : 2);
export const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

// Any file the primary source cannot give correctly: each X Layer node directly, then the Lifeboat.
async function fallbackRead(path: string, sha: `0x${string}`): Promise<Uint8Array> {
  if (!HOME) throw new Error(`${path}: no other source`);
  for (const r of HOME.rpcs) {
    const b = await readSiteFile({ rpcs: [r], container: HOME.container, registry: HOME.registry }, path).catch(() => null);
    if (b && sha256Hex(b) === sha.toLowerCase()) return b;
  }
  return viaLifeboat(`${path}: not retrievable from X Layer`, async (p, rpc) => {
    const e = (await openLifeboat(rpc, p.lifeboat, p.lifeboatSha256)).find((x) => x.path === path);
    if (!e || e.sha256.toLowerCase() !== sha.toLowerCase()) throw new Error(`${path} is not in this Lifeboat`);
    return recoverFile(rpc, e);
  });
}

// Package files next to the page (a TapeKit shell or a local copy) first; then X Layer's site store; then the Lifeboat,
// which needs only the circuit's seal and eth_getCode, so it still works if the site store, container logic, names or
// gateways change or disappear.
export async function load(): Promise<Loaded> {
  const want = new URLSearchParams(location.search).get("source");
  if (!want) {
    try {
      return { ...(await loadManifest({ kind: "origin" })), fallback: fallbackRead };
    } catch {}
  }
  if (!HOME) throw new Error("This copy has no package files next to it and no X Layer address to read them from.");
  let why = "requested";
  if (want !== "lifeboat") {
    try {
      return { ...(await loadManifest({ kind: "xlayer", rpcs: HOME.rpcs, container: HOME.container, registry: HOME.registry })), fallback: fallbackRead };
    } catch (e) {
      why = (e as Error).message;
    }
  }
  return viaLifeboat(`X Layer's site store could not be used (${why})`, async (p, rpc) => {
    const entries = await openLifeboat(rpc, p.lifeboat, p.lifeboatSha256);
    return loadManifest({ kind: "lifeboat", seal: p.seal, rpc, entries: new Map(entries.map((e) => [e.path, e])), manifestSha256: p.manifest, why });
  });
}

export function sourceLabel(s: Source): string {
  if (s.kind === "xlayer") return "read directly from X Layer";
  if (s.kind === "lifeboat") return `recovered from X Layer through the seal's Lifeboat (immutable chunk contracts; the site store was not used${s.why === "requested" ? "" : ` because: ${s.why}`})`;
  return location.hostname.endsWith("tapekit.org") || location.protocol.startsWith("tape") ? "served from X Layer by TapeKit" : `served by ${location.host || "a local file"}`;
}

// Each node is asked who holds the circuit (the processor's logic is behind a renounced beacon). The holder becomes a
// seal candidate only if the same node returns AfterlightSeal's code for it (immutables masked) and pins pointing at
// this container. A lying node can add a candidate but cannot hide another node's, and a candidate is used only if its
// Lifeboat and manifest pass every check; candidates are tried as nodes answer, so a slow honest node still counts.
interface Pins { seal: string; manifest: string; lifeboat: string; lifeboatSha256: `0x${string}` }
interface Probe { pins: Pins[]; holders: Set<string>; done: boolean; wake: (() => void)[] }
const SEAL_GETTERS = ["0x90e534a7", "0xce1b1d43", "0x030c9d5c", "0xd408b96c", "0xc3cd0005", "0x8770abb5"];

async function candidateFrom(node: string): Promise<Pins | { holder: string }> {
  const h = HOME!, pool = createRpcPool([node], { timeoutMs: RPC_TIMEOUT_MS });
  const call = (to: string, data: string) => pool.call<string>("eth_call", [{ to, data }, "latest"]);
  const holder = `0x${(await call(h.processor, `0x6352211e${BigInt(h.circuitId).toString(16).padStart(64, "0")}`)).slice(26)}`;
  const raw = await pool.call<string>("eth_getCode", [holder, "latest"]);
  if (typeof raw !== "string" || raw.length <= 2) return { holder };
  const code = hexToBytes(raw as Hex);
  for (const [start, len] of SEAL_CODE.refs) code.fill(0, start, start + len);
  if (bytesToHex(keccak256(code)) !== SEAL_CODE.hash) return { holder };
  const [container, processor, circuit, manifest, lifeboat, lifeboatSha256] = await Promise.all(SEAL_GETTERS.map((s) => call(holder, s)));
  const same = `0x${container!.slice(26)}`.toLowerCase() === h.container.toLowerCase() && `0x${processor!.slice(26)}`.toLowerCase() === h.processor.toLowerCase() && BigInt(circuit!) === BigInt(h.circuitId);
  return same ? { seal: holder, manifest: manifest!.toLowerCase(), lifeboat: `0x${lifeboat!.slice(26)}`, lifeboatSha256: lifeboatSha256!.toLowerCase() as `0x${string}` } : { holder };
}

let probe: Probe | null = null;
function startProbe(): Probe {
  if (probe) return probe;
  const p: Probe = (probe = { pins: [], holders: new Set(), done: !HOME?.rpcs.length, wake: [] });
  let left = HOME?.rpcs.length ?? 0;
  for (const node of HOME?.rpcs ?? []) {
    candidateFrom(node).then((r) => {
      if (!("seal" in r)) p.holders.add(r.holder.toLowerCase());
      else if (!p.pins.some((x) => x.seal === r.seal && x.manifest === r.manifest && x.lifeboat === r.lifeboat && x.lifeboatSha256 === r.lifeboatSha256)) p.pins.push(r);
    }, () => {}).finally(() => {
      if (--left === 0) p.done = true;
      for (const w of p.wake.splice(0)) w();
    });
  }
  return p;
}

async function* sealCandidates(): AsyncGenerator<Pins> {
  const p = startProbe();
  for (let i = 0; ; ) {
    if (i < p.pins.length) yield p.pins[i++]!;
    else if (p.done) return;
    else await new Promise<void>((r) => p.wake.push(r));
  }
}

async function viaLifeboat<T>(why: string, use: (p: Pins, rpc: RpcPool) => Promise<T>): Promise<T> {
  const rpc = createRpcPool(HOME!.rpcs, { maxBatch: 8 });
  let last: unknown = null;
  for await (const p of sealCandidates()) {
    try {
      return await use(p, rpc);
    } catch (e) {
      last = e;
    }
  }
  throw new Error(last ? `${why}, and no seal's Lifeboat gave data that passes the checks (${(last as Error).message})` : `${why}, and no reachable X Layer node shows the circuit held by a genuine seal, so there is no Lifeboat to fall back on`);
}

export interface TrustLine { tone: "ok" | "bad" | "warn" | ""; text: string }

export async function trustLines(l: Loaded): Promise<TrustLine[]> {
  const out: TrustLine[] = [{ tone: "", text: `Package manifest SHA-256 ${short(l.manifestSha256)} · files ${sourceLabel(l.source)}` }];
  if (!HOME) return [...out, { tone: "warn", text: "This copy is not published on X Layer yet. Every proof is still checked against Ethereum." }];
  let other: Pins | null = null;
  for await (const p of sealCandidates()) {
    if (p.manifest === l.manifestSha256.toLowerCase()) {
      return [...out, { tone: "ok", text: `Sealed: seal ${short(p.seal)} pins this exact manifest and a Lifeboat index, so the publisher can no longer change these files. If TapeOut's site store or container logic were ever changed, the original bytes would still be recoverable from their immutable chunk contracts (open with ?source=lifeboat, or \`afterlight verify --seal\`).` }];
    }
    other ??= p;
  }
  const holders = [...startProbe().holders];
  if (other) out.push({ tone: "bad", text: `A seal pins a different manifest (${short(other.manifest)}). Do not trust these files.` });
  else if (holders.length) out.push({ tone: "warn", text: `Not sealed yet: the circuit is held by ${holders.map(short).join(" or ")}, not a seal, so its files can still change. Every proof is still checked against Ethereum.` });
  else out.push({ tone: "warn", text: "Seal status could not be read from X Layer right now." });
  return out;
}

export async function totals(l: Loaded): Promise<{ eth: string; dai: string; block: number; leaves: number }> {
  const sets = l.manifest.claimSets;
  let e = 0n, d = 0n, block = 0;
  for (const x of await Promise.all(sets.map((s) => contractHoldings(s.contract, s.assets.find((a) => a.token)!.token!)))) {
    e += x.eth; d += x.dai; block = Math.max(block, x.block);
  }
  return { eth: eth(e).split(".")[0]!, dai: dai(d).split(".")[0]!, block, leaves: sets.reduce((n, s) => n + s.segments.reduce((m, g) => m + g.leaves, 0), 0) };
}

export function parseAddresses(input: string): { addresses: string[] } | { error: string } {
  const all = [...new Set(input.trim().toLowerCase().split(/[\s,;]+/).filter(Boolean))];
  const bad = all.filter((a) => !/^0x[0-9a-f]{40}$/.test(a));
  if (!all.length || bad.length) return { error: bad.length ? `Not a full 0x address (42 characters): ${bad.slice(0, 3).join(", ")}` : "Enter a full 0x address (42 characters)." };
  if (all.length > 50) return { error: "Up to 50 addresses at a time." };
  return { addresses: all };
}

export function capsuleOf(c: Claim, l: Loaded): BlastCapsule {
  const seg = c.set.segments.find((g) => g.tree === c.tree)!;
  const capsule: BlastCapsule = {
    format: CAPSULE_FORMAT, adapter: "blast-exit-v1", chainId: 1, contract: c.set.contract as Hex, account: bytesToHex(c.record.account) as Hex,
    ethWei: c.record.a.toString(), daiWei: c.record.b.toString(), redeemers: c.record.list.map(bytesToHex) as Hex[], proof: c.proof, root: c.root,
    from: { manifestSha256: l.manifestSha256, segment: seg.path, segmentSha256: seg.sha256 },
  };
  checkBlastCapsule(capsule);
  return capsule;
}

export function networkHosts(): { hosts: [string, number][]; blast: boolean } {
  const hosts = new Map<string, number>();
  for (const e of performance.getEntriesByType("resource")) {
    try {
      const u = new URL(e.name);
      hosts.set(u.host || "this page", (hosts.get(u.host || "this page") ?? 0) + 1);
    } catch {}
  }
  return { hosts: [...hosts].sort((a, b) => b[1] - a[1]), blast: [...hosts.keys()].some((x) => /(^|\.)blast\.io$/.test(x)) };
}

// Ethereum checks for several claim cards run one after another, as before, so a long redeemer list does not flood
// public providers.
let queue: Promise<unknown> = Promise.resolve();
export function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

export const xlayerRpcs = (): string[] => HOME?.rpcs ?? [];
export const homeInfo = () => HOME && { container: HOME.container, processor: HOME.processor, circuitId: HOME.circuitId, registry: HOME.registry, name: HOME.name };

// The Lifeboat a genuine seal pins for this manifest (null until the package is sealed).
export async function sealedLifeboat(manifestSha256: string): Promise<{ seal: string; head: string; indexSha256: `0x${string}` } | null> {
  for await (const p of sealCandidates()) if (p.manifest === manifestSha256.toLowerCase()) return { seal: p.seal, head: p.lifeboat, indexSha256: p.lifeboatSha256 };
  return null;
}
