"use client";
import { useEffect, useState } from "react";
import { decodeFunctionResult, encodeFunctionData, type Hex } from "viem";
import { sha256Hex } from "@afterlight/core";
import { createRpcPool } from "@afterlight/engine/rpc";
import { encodeIndex, openLifeboat, recoverFile, splitParts, type LifeboatEntry } from "@afterlight/engine/lifeboat";
import { SITE_REGISTRY_ABI, XLAYER } from "@afterlight/engine/xlayer";
import { fileInfo } from "@afterlight/engine/read";
import { sealedLifeboat, short, xlayerRpcs } from "../../lib/app.ts";
import { useLive } from "../app.tsx";
import { Badge, Code, REPO, Section, field, ghostBtn, primaryBtn } from "../ui.tsx";

const COIN_OP = "0x996907b94e58d33C469Fc6ac572C0a212D06b507";
const kb = (n: number) => `${(n / 1024).toFixed(n < 10_240 ? 1 : 0)} KB`;

function OwnLifeboat() {
  const { loaded } = useLive();
  const [card, setCard] = useState({ head: "", sha: "" });
  const [sealedFrom, setSealedFrom] = useState<string | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const p = new URLSearchParams(location.search);
    if (p.get("lifeboat") && p.get("indexSha")) setCard({ head: p.get("lifeboat")!, sha: p.get("indexSha")! });
    if (loaded) sealedLifeboat(loaded.manifestSha256).then((l) => { if (l) { setCard({ head: l.head, sha: l.indexSha256 }); setSealedFrom(l.seal); } }, () => {});
  }, [loaded]);

  async function run() {
    setBusy(true);
    const say = (s: string) => setLog((l) => [...l, s]);
    setLog([]);
    try {
      const t0 = performance.now();
      const rpc = createRpcPool(xlayerRpcs(), { maxBatch: 8 });
      const entries = await openLifeboat(rpc, card.head, card.sha as `0x${string}`);
      const chunks = entries.reduce((n, e) => n + e.chunks.length, 0);
      say(`✓ Index read from its data contracts and matches the card's SHA-256: ${entries.length} files, ${chunks} chunk contracts, ${(entries.reduce((n, e) => n + e.size, 0) / 1e6).toFixed(1)} MB`);
      for (const path of ["afterlight.json", "recover.html"]) {
        const e = entries.find((x) => x.path === path);
        if (!e) continue;
        const b = await recoverFile(rpc, e);
        say(`✓ ${path}: rebuilt from ${e.chunks.length} chunk contract${e.chunks.length > 1 ? "s" : ""} with eth_getCode, ${kb(b.length)}, SHA-256 ${short(sha256Hex(b))} matches the index`);
        if (path === "afterlight.json" && loaded) say(sha256Hex(b) === loaded.manifestSha256 ? "✓ It is the same manifest this page is running from" : "✕ It is a different manifest from the one this page loaded");
      }
      say(`Done in ${((performance.now() - t0) / 1000).toFixed(1)} s. SiteRegistry, the container, the .tape name and the gateway were not used.`);
    } catch (e) {
      say(`✕ Refused: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <p className="m-0"><Badge kind="live" /> Reads X Layer mainnet now, from your browser.</p>
      {sealedFrom ? <p className="text-sm text-muted">Card values come from the seal {short(sealedFrom)}, which pins this manifest.</p> : <p className="text-sm text-muted">Once the package is sealed, the seal supplies these values automatically. Until then, paste them from a recovery card.</p>}
      <div className="flex flex-wrap gap-2.5">
        <input aria-label="Lifeboat head (data contract address)" className={field} spellCheck={false} placeholder="Lifeboat head 0x…" value={card.head} onChange={(e) => setCard({ ...card, head: e.target.value.trim() })} />
        <input aria-label="Index SHA-256" className={field} spellCheck={false} placeholder="Index SHA-256 0x…" value={card.sha} onChange={(e) => setCard({ ...card, sha: e.target.value.trim() })} />
        <button className={primaryBtn} disabled={busy || !/^0x[0-9a-fA-F]{40}$/.test(card.head) || !/^0x[0-9a-fA-F]{64}$/.test(card.sha)} onClick={run}>{busy ? "Rebuilding…" : "Rebuild from the Lifeboat"}</button>
      </div>
      <ul className="mt-3 list-none p-0 font-mono text-[13px]">{log.map((l, i) => <li key={i} className={l.startsWith("✕") ? "text-bad" : l.startsWith("✓") ? "text-ok" : "text-muted"}>{l}</li>)}</ul>
    </div>
  );
}

function AnySite() {
  const [container, setContainer] = useState(COIN_OP);
  const [state, setState] = useState<{ log: string[]; entries: LifeboatEntry[]; busy: boolean }>({ log: [], entries: [], busy: false });
  const [pick, setPick] = useState("");

  async function inspect() {
    const say = (s: string) => setState((x) => ({ ...x, log: [...x.log, s] }));
    setState({ log: [], entries: [], busy: true });
    try {
      const rpc = createRpcPool(xlayerRpcs(), { maxBatch: 8 });
      const call = async <T,>(fn: "pathCount" | "pathsRange" | "chunksOf", args: unknown[]) =>
        decodeFunctionResult({ abi: SITE_REGISTRY_ABI, functionName: fn, data: (await rpc.batch([{ to: XLAYER.siteRegistry, data: encodeFunctionData({ abi: SITE_REGISTRY_ABI, functionName: fn, args: args as never }) }]))[0] as Hex }) as T;
      const count = Number(await call<bigint>("pathCount", [container]));
      const paths = await call<string[]>("pathsRange", [container, 0n, BigInt(count)]);
      say(`✓ ${count} files listed by SiteRegistry for ${short(container)}`);
      const entries: LifeboatEntry[] = [];
      for (const path of paths) {
        const info = await fileInfo(rpc, container, path);
        if (!info.chunkCount) continue;
        entries.push({ path, size: info.size, sha256: info.sha256, chunks: (await call<string[]>("chunksOf", [container, path])).map((a) => a.toLowerCase() as Hex) });
        if (entries.length % 20 === 0) say(`… ${entries.length} files indexed`);
      }
      const index = encodeIndex(entries);
      say(`✓ Lifeboat index built: ${entries.length} files, ${entries.reduce((n, e) => n + e.chunks.length, 0)} chunk contracts, ${kb(index.length)}`);
      say(`The site's recovery card would carry this index SHA-256: ${sha256Hex(index)}. Pinning it costs ${splitParts(index).length + 1} small data contracts (about ${(index.length * 200 + (splitParts(index).length + 1) * 53_000).toLocaleString("en-US")} gas); this page does not deploy anything.`);
      setState((x) => ({ ...x, entries }));
      setPick(entries.find((e) => e.path === "index.html")?.path ?? entries[0]?.path ?? "");
    } catch (e) {
      say(`✕ ${(e as Error).message}`);
    } finally {
      setState((x) => ({ ...x, busy: false }));
    }
  }

  async function rebuild() {
    const e = state.entries.find((x) => x.path === pick);
    if (!e) return;
    const say = (s: string) => setState((x) => ({ ...x, log: [...x.log, s] }));
    try {
      const t0 = performance.now();
      const b = await recoverFile(createRpcPool(xlayerRpcs(), { maxBatch: 8 }), e);
      say(`✓ ${e.path}: ${kb(b.length)} rebuilt from ${e.chunks.length} chunk contract${e.chunks.length > 1 ? "s" : ""} with eth_getCode alone in ${((performance.now() - t0) / 1000).toFixed(1)} s; SHA-256 matches what SiteRegistry recorded`);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([b.slice()]));
      a.download = e.path.split("/").pop()!;
      a.textContent = `Save ${e.path}`;
      setState((x) => ({ ...x, log: [...x.log, `↓ ${a.href}|${a.download}`] }));
    } catch (err) {
      say(`✕ ${(err as Error).message}`);
    }
  }

  return (
    <div>
      <p className="m-0"><Badge kind="live" /> Read-only, X Layer mainnet. COIN-OP is an unrelated TapeOut site, used with no change to it.</p>
      <div className="mt-3 flex flex-wrap gap-2.5">
        <input aria-label="TapeOut container address" className={field} spellCheck={false} value={container} onChange={(e) => setContainer(e.target.value.trim())} />
        <button className={primaryBtn} disabled={state.busy || !/^0x[0-9a-fA-F]{40}$/.test(container)} onClick={inspect}>{state.busy ? "Reading…" : "List files and build its index"}</button>
      </div>
      {state.entries.length ? (
        <div className="mt-3 flex flex-wrap items-center gap-2.5">
          <label htmlFor="pick" className="text-sm text-muted">Rebuild one file from its chunks:</label>
          <select id="pick" className="rounded-card border border-line bg-panel px-3 py-2 text-ink" value={pick} onChange={(e) => setPick(e.target.value)}>
            {state.entries.map((e) => <option key={e.path} value={e.path}>{e.path} ({kb(e.size)})</option>)}
          </select>
          <button className={ghostBtn} onClick={rebuild}>Rebuild</button>
        </div>
      ) : null}
      <ul className="mt-3 list-none p-0 font-mono text-[13px] break-all">
        {state.log.map((l, i) => l.startsWith("↓ ")
          ? <li key={i}><a className="underline" href={l.slice(2).split("|")[0]} download={l.split("|")[1]}>Save the rebuilt file</a></li>
          : <li key={i} className={l.startsWith("✕") ? "text-bad" : l.startsWith("✓") ? "text-ok" : "text-muted"}>{l}</li>)}
      </ul>
    </div>
  );
}

export function LifeboatView() {
  return (
    <>
      <section className="pt-8">
        <h1 className="mb-3 text-[clamp(30px,5vw,44px)] leading-tight font-bold">Lifeboat: rebuild a TapeOut site without its registry or gateway</h1>
        <p className="max-w-[780px] text-[18px]">Every file of a TapeOut site is stored on X Layer as small chunk contracts that can never change. Normally you reach them through TapeOut&apos;s site registry and gateway, which their operators can upgrade. A Lifeboat is an index of those chunk contracts, stored as data contracts itself, plus a recovery card: two values that let anyone rebuild every original file with plain <code>eth_getCode</code>, checked byte for byte, even if the registry, names or gateway change or disappear.</p>
      </section>

      <Section title="How it fits together" kicker="In one picture">
        <ol className="grid list-none grid-cols-[repeat(auto-fit,minmax(170px,1fr))] gap-3 p-0 text-[15px]">
          {[
            ["Your site's files", "index.html, data, scripts…"],
            ["Chunk contracts", "24,000-byte immutable contracts on X Layer, created by SiteRegistry"],
            ["Lifeboat index", "every file's path, size, SHA-256 and chunk addresses, stored as data contracts"],
            ["Recovery card", "the index's head address and SHA-256 (or, once sealed, just the seal)"],
            ["Any X Layer node", "the 11 KB reader rebuilds and checks every file, then can serve it"],
          ].map(([t, d], i) => <li key={t} className="border-l-2 border-accent pl-3"><b className="block">{i + 1}. {t}</b><span className="text-muted">{d}</span></li>)}
        </ol>
      </Section>

      <Section title="Rebuild Afterlight from its own Lifeboat" kicker="Try it">
        <OwnLifeboat />
      </Section>

      <Section title="Any TapeOut site: COIN-OP" kicker="Try it on someone else's site">
        <AnySite />
        <p className="mt-4"><Badge kind="fork" /> On a fork of X Layer mainnet, COIN-OP&apos;s Lifeboat index was pinned and the whole site (143 files, 3.68 MB) was rebuilt from the card alone into an empty folder in 30 s, then rendered in a browser (<a className="underline" href={`${REPO}/blob/main/docs/results/lifeboat/coinop-pin-fork.json`} target="_blank" rel="noopener noreferrer">result</a>, <a className="underline" href={`${REPO}/blob/main/docs/results/lifeboat/coinop-rebuilt-from-chunks.png`} target="_blank" rel="noopener noreferrer">screenshot</a>). Nothing was deployed on mainnet for COIN-OP; pinning is its owner&apos;s choice.</p>
      </Section>

      <Section title="Give your own TapeOut site a Lifeboat" kicker="For TapeOut developers">
        <Code>{`# 1. Build and pin the index for your container (a few small data contracts; you pay the gas)
node --import tsx scripts/lifeboat/pin-site.ts --container 0xYourContainer --key-file path/to/key.json
# (rehearse first on a local fork: add --fork, nothing is spent)
# 2. Anyone can then rebuild and serve your site from the card alone, with no TapeOut infrastructure:
node lifeboat.mjs --head 0xHead --index-sha 0xIndexSha --rpc https://xlayer.drpc.org --out site --serve`}</Code>
        <p className="text-sm text-muted">The reader is one dependency-free file (<a className="underline" href="lifeboat.mjs" download>lifeboat.mjs</a>, also stored on X Layer as a single chunk). A Lifeboat recovers a site&apos;s files; it cannot recover an external backend, an API or chain state the site depended on, and it does not survive X Layer itself. Guide: <a className="underline" href="#/docs/lifeboat">Lifeboat</a>.</p>
      </Section>
    </>
  );
}
