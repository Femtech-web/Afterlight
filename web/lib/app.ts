import type { Hex } from "viem";
import { bytesToHex, hexToBytes, keccak256, sha256Hex } from "@afterlight/core";
import { openLifeboat, recoverFile } from "@afterlight/engine/lifeboat";
import { createRpcPool } from "@afterlight/engine/rpc";
import { CAPSULE_FORMAT, checkBlastCapsule, type BlastCapsule } from "@afterlight/blast";
import { contractHoldings, preferEthRpc } from "./eth.ts";
import { loadManifest, type Claim, type Loaded, type Source } from "./data.ts";
import { RPC_TIMEOUT_MS, ethCall, readSiteFile } from "./xlayer.ts";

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
  if (HOME && ownX && /^https?:\/\//.test(ownX) && !HOME.rpcs.includes(ownX)) HOME.rpcs.unshift(ownX);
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
  const pins = await sealPins();
  if (!pins) throw new Error(`${path}: not retrievable from X Layer, and there is no sealed Lifeboat`);
  const rpc = createRpcPool(HOME.rpcs, { maxBatch: 8 });
  const e = (await openLifeboat(rpc, pins.lifeboat, pins.lifeboatSha256)).find((x) => x.path === path);
  if (!e) throw new Error(`${path} is not in the Lifeboat`);
  return recoverFile(rpc, e);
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
  const pins = await sealPins();
  if (!pins) throw new Error(`X Layer's site store could not be used (${why}) and the circuit is not held by a genuine seal, so there is no Lifeboat to fall back on.`);
  const rpc = createRpcPool(HOME.rpcs, { maxBatch: 8 });
  const entries = await openLifeboat(rpc, pins.lifeboat, pins.lifeboatSha256);
  return loadManifest({ kind: "lifeboat", seal: pins.seal, rpc, entries: new Map(entries.map((e) => [e.path, e])), manifestSha256: pins.manifest, why });
}

export function sourceLabel(s: Source): string {
  if (s.kind === "xlayer") return "read directly from X Layer";
  if (s.kind === "lifeboat") return `recovered from X Layer through the seal's Lifeboat (immutable chunk contracts; the site store was not used${s.why === "requested" ? "" : ` because: ${s.why}`})`;
  return location.hostname.endsWith("tapekit.org") || location.protocol.startsWith("tape") ? "served from X Layer by TapeKit" : `served by ${location.host || "a local file"}`;
}

// The circuit's holder (the processor's logic is behind a renounced beacon) counts as the seal only if its code is
// AfterlightSeal's (immutables masked) and it points at this container; its pins are then fixed forever.
interface Pins { seal: string; manifest: string; lifeboat: string; lifeboatSha256: `0x${string}` }

async function holderOf(): Promise<string> {
  const word = (n: bigint) => n.toString(16).padStart(64, "0");
  return `0x${(await ethCall(HOME!.rpcs, HOME!.processor, `0x6352211e${word(BigInt(HOME!.circuitId))}` as Hex)).slice(26)}`;
}

let pinsRead: Promise<Pins | null> | null = null;
function sealPins(): Promise<Pins | null> {
  return (pinsRead ??= (async () => {
    if (!HOME) return null;
    const seal = await holderOf();
    // The seal's code is asked of every X Layer node; all that answer within 3 s of the first must agree.
    const codes: string[] = [];
    await new Promise<void>((done) => {
      let left = HOME.rpcs.length, grace: ReturnType<typeof setTimeout> | undefined;
      for (const u of HOME.rpcs) {
        fetch(u, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getCode", params: [seal, "latest"] }), signal: AbortSignal.timeout(RPC_TIMEOUT_MS) })
          .then((r) => r.json() as Promise<{ result?: unknown }>)
          .then((j) => { if (typeof j.result === "string") { codes.push(j.result); grace ??= setTimeout(done, 3_000); } }, () => {})
          .finally(() => { if (--left === 0) done(); });
      }
    });
    if (!codes.length || codes.some((c) => c !== codes[0])) return null;
    const code = hexToBytes(codes[0]!);
    for (const [start, len] of SEAL_CODE.refs) code.fill(0, start, start + len);
    if (bytesToHex(keccak256(code)) !== SEAL_CODE.hash) return null;
    const [container, processor, circuit, manifest, lifeboat, lifeboatSha256] = await Promise.all(
      ["0x90e534a7", "0xce1b1d43", "0x030c9d5c", "0xd408b96c", "0xc3cd0005", "0x8770abb5"].map((s) => ethCall(HOME.rpcs, seal, s as Hex)));
    const same = `0x${container!.slice(26)}`.toLowerCase() === HOME.container.toLowerCase() && `0x${processor!.slice(26)}`.toLowerCase() === HOME.processor.toLowerCase() && BigInt(circuit!) === BigInt(HOME.circuitId);
    return same ? { seal, manifest: manifest!, lifeboat: `0x${lifeboat!.slice(26)}`, lifeboatSha256: lifeboatSha256! } : null;
  })());
}

export interface TrustLine { tone: "ok" | "bad" | "warn" | ""; text: string }

export async function trustLines(l: Loaded): Promise<TrustLine[]> {
  const out: TrustLine[] = [{ tone: "", text: `Package manifest SHA-256 ${short(l.manifestSha256)} · files ${sourceLabel(l.source)}` }];
  try {
    const p = HOME ? await sealPins() : null;
    if (p && p.manifest.toLowerCase() === l.manifestSha256) out.push({ tone: "ok", text: `Sealed: seal ${short(p.seal)} pins this exact manifest and a Lifeboat index, so the publisher can no longer change these files. If TapeOut's site store or container logic were ever changed, the original bytes would still be recoverable from their immutable chunk contracts (open with ?source=lifeboat, or \`afterlight verify --seal\`).` });
    else if (p) out.push({ tone: "bad", text: `The seal pins a different manifest (${short(p.manifest)}). Do not trust these files.` });
    else if (!HOME) out.push({ tone: "warn", text: "This copy is not published on X Layer yet. Every proof is still checked against Ethereum." });
    else out.push({ tone: "warn", text: `Not sealed yet: the publisher ${short(await holderOf())} can still change files. Every proof is still checked against Ethereum.` });
  } catch {
    out.push({ tone: "warn", text: "Seal status could not be read from X Layer right now." });
  }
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
