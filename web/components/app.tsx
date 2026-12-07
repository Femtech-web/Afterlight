"use client";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { HEADER_BYTES, decodeBody, decodeHeader } from "@afterlight/core";
import { blastTree } from "@afterlight/blast";
import type { Hex } from "viem";
import { getFile, type Loaded } from "../lib/data.ts";
import { isRootAccepted } from "../lib/eth.ts";
import { applyOwnNodes, load, networkHosts, parseAddresses, store, totals, trustLines, type TrustLine } from "../lib/app.ts";
import { ghost, primary } from "./claim-card.tsx";
import { Results } from "./lookup.tsx";

const input = "min-w-0 flex-[1_1_360px] rounded-card border border-line bg-panel px-4 py-3.5 font-mono text-[15px] text-ink placeholder:text-muted";
const toneClass = { ok: "ok text-ok", bad: "bad text-bad", warn: "warn text-warn", "": "" } as const;

export function App() {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [address, setAddress] = useState("");
  const [query, setQuery] = useState<{ n: number; addresses: string[] } | { error: string } | null>(null);
  const [money, setMoney] = useState<Awaited<ReturnType<typeof totals>> | null>(null);
  const [trust, setTrust] = useState<TrustLine[]>([]);
  const [net, setNet] = useState<ReturnType<typeof networkHosts>>({ hosts: [], blast: false });
  const [nodes, setNodes] = useState({ x: "", e: "", m: "" });
  const [verify, setVerify] = useState<{ text: string; tone: "" | "ok" | "bad"; running: boolean }>({ text: "", tone: "", running: false });
  const started = useRef(false);
  const refreshNetwork = useCallback(() => setNet(networkHosts()), []);

  const submit = useCallback((text: string) => {
    const p = parseAddresses(text);
    setQuery((q) => ("error" in p ? p : { n: (q && "n" in q ? q.n : 0) + 1, addresses: p.addresses }));
  }, []);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    applyOwnNodes();
    setNodes({ x: store("afterlight.xrpc") ?? "", e: store("afterlight.erpc") ?? "", m: store("afterlight.mirror") ?? "" });
    const q = new URLSearchParams(location.search).get("address") ?? location.hash.slice(1);
    if (q) { setAddress(q); submit(q); }
    load().then((l) => {
      setLoaded(l);
      totals(l).then(setMoney, () => {});
      trustLines(l).then(setTrust);
    }, (e) => setLoadError((e as Error).message));
  }, [submit]);

  useEffect(() => {
    refreshNetwork();
    const t = setInterval(refreshNetwork, 2_000);
    return () => clearInterval(t);
  }, [refreshNetwork]);

  async function verifyAll() {
    if (!loaded) return;
    setVerify({ text: "", tone: "", running: true });
    try {
      const segs = loaded.manifest.claimSets.flatMap((s) => s.segments.map((g) => ({ s, g })));
      let ok = 0, bytes = 0;
      const t0 = performance.now();
      for (const [i, { s, g }] of segs.entries()) {
        const file = await getFile(loaded, g.path, g.sha256);
        bytes += file.length;
        const head = decodeHeader(file);
        const body = await new Response(new Blob([file.slice(HEADER_BYTES)]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
        const { root } = await blastTree(decodeBody(new Uint8Array(body), head.leafCount, head.rawLength));
        if (root === g.root && (await isRootAccepted(s.contract, root as Hex))) ok++;
        setVerify({ text: `${i + 1}/${segs.length} trees · ${ok} roots rebuilt and accepted by Ethereum · ${(bytes / 1e6).toFixed(1)} MB · ${((performance.now() - t0) / 1000).toFixed(0)} s`, tone: "", running: true });
      }
      setVerify((v) => ({ ...v, tone: ok === segs.length ? "ok" : "bad", running: false }));
    } catch (e) {
      setVerify({ text: String(e), tone: "bad", running: false });
    }
    refreshNetwork();
  }

  function saveNodes(ev: FormEvent) {
    ev.preventDefault();
    store("afterlight.xrpc", nodes.x.trim());
    store("afterlight.erpc", nodes.e.trim());
    store("afterlight.mirror", nodes.m.trim());
    location.reload();
  }

  const leaves = money?.leaves ?? 2_212_140;
  return (
    <>
      <header className="mx-auto flex max-w-[980px] flex-wrap items-center justify-between gap-4 px-4 py-[18px]">
        <span className="inline-flex items-center gap-2.5 font-bold tracking-[.02em]">
          <span className="size-3.5 rounded-full bg-[radial-gradient(circle_at_35%_35%,#ffd39a,var(--accent)_60%,transparent_70%)] shadow-[0_0_18px_var(--accent)]" aria-hidden="true" />
          Afterlight
        </span>
        <span className="text-muted">Blast recovery package · independent, not affiliated with Blast · <a className="underline" href="recover.html">lightweight version</a></span>
      </header>
      <main className="mx-auto max-w-[980px] px-4">
        <section className="pt-12 pb-6">
          <p className="mb-2 font-semibold text-accent">Blast L2 shut down on 4 November 2026</p>
          <h1 className="mb-[18px] text-[clamp(34px,6vw,58px)] leading-[1.05] font-bold tracking-[-.02em]">The chain is gone.<br />Your claim isn&apos;t.</h1>
          <p className="max-w-[760px] text-[19px]">
            Blast&apos;s recovery contracts on Ethereum still hold <b>{money?.eth ?? "…"} ETH</b> and <b>{money?.dai ?? "…"} DAI</b>, and they pay forever. Every claim needs a proof that only blast.io could produce. This page and the data behind all <b>{leaves.toLocaleString("en-US")}</b> proofs live on X Layer through TapeOut, so recovery keeps working after blast.io is gone.
          </p>
          <p className="text-sm text-muted">{money ? `live from Ethereum, block ${money.block.toLocaleString("en-US")}` : loadError ? "" : loaded ? "Reading Blast's contracts on Ethereum…" : "Loading the recovery package…"}</p>
          <ol className="mt-6 grid list-none grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-2.5 p-0 text-sm" aria-label="How recovery works">
            {[
              ["1 · Discover", "Paste your address. Only an Ethereum node sees it, for the status check."],
              ["2 · Verify", "Your proof is rebuilt here and checked with Blast's contract."],
              ["3 · Preserve", "Save a 2 KB capsule that works even if this page is gone."],
              ["4 · Prepare", "See the exact transaction in plain words before anything is signed."],
              ["5 · Recover", "Send it from your own wallet; Blast's contract pays you."],
            ].map(([t, d]) => (
              <li key={t} className="rounded-card border border-line bg-panel p-3"><b className="block">{t}</b><span className="text-muted">{d}</span></li>
            ))}
          </ol>
          <form id="form" className="mt-6 mb-2 flex flex-wrap gap-2.5" autoComplete="off" onSubmit={(ev) => { ev.preventDefault(); submit(address); }}>
            <label htmlFor="address" className="sr-only">Address that held funds on Blast (several can be separated by spaces or commas)</label>
            <input id="address" className={input} spellCheck={false} autoCapitalize="off" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="0x… address (or several, separated by spaces) that held funds on Blast" />
            <button className={primary} type="submit">Check</button>
          </form>
          <p className="text-sm text-muted">No wallet needed to check. Afterlight never asks for a seed phrase or private key, never holds funds and adds no contract of its own: claims go straight to Blast&apos;s contract. Addresses are checked on your device; nothing is sent to an Afterlight server.</p>
        </section>

        <section id="results" aria-live="polite" className="my-7">
          {loadError ? <p className="bad text-bad">Could not load the recovery package: {loadError}</p>
            : query && "error" in query ? <p className="bad text-bad">{query.error}</p>
            : query && !loaded ? <p className="text-muted">Loading the recovery package; your lookup starts as soon as it is checked…</p>
            : query && loaded ? <Results key={query.n} addresses={query.addresses} loaded={loaded} onChange={refreshNetwork} />
            : null}
        </section>

        <section className="my-7">
          <h2 className="mb-3 text-[22px] font-semibold">Why this keeps working</h2>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-[18px]">
            {[
              ["The money", <>Blast&apos;s BlastExit contracts on Ethereum gave up all admin control (<span className="font-mono text-[13px]">authority = 0x…dEaD</span>). Nobody can pause, sweep or change them. They pay any valid claim, forever.</>],
              ["The proofs", <>Each claim needs a Merkle proof. Afterlight keeps every one of Blast&apos;s {leaves.toLocaleString("en-US")} records on X Layer and rebuilds your proof on this device. All 65 trees rebuild to roots Ethereum accepts.</>],
              ["The page", <>This page is stored on X Layer too. TapeKit checks every byte against its on-chain SHA-256 and runs no script from anywhere else. The whole package is pinned by one manifest hash.</>],
            ].map(([title, body]) => (
              <div key={title as string} className="rounded-card border border-line bg-panel p-4">
                <h3 className="mb-1.5 text-[17px] font-semibold">{title}</h3>
                <p className="m-0">{body}</p>
              </div>
            ))}
          </div>
          <ul id="trust" className="checks my-3 grid list-none gap-1.5 p-0">
            {trust.map((t) => <li key={t.text} className={toneClass[t.tone]}>{t.text}</li>)}
          </ul>
        </section>

        <section className="walkaway my-7">
          <h2 className="mb-3 text-[22px] font-semibold">What this page depends on</h2>
          <p>Hosts contacted so far, read from your browser&apos;s own network log: <b id="blast-contacted" className={net.blast ? "bad text-bad" : "ok text-ok"}>{net.blast ? "blast.io WAS contacted" : "blast.io: never contacted"}</b></p>
          <ul id="network" className="flex list-none flex-wrap gap-2 p-0">
            {net.hosts.map(([host, n]) => <li key={host} className="rounded-full border border-line bg-panel px-3 py-1 text-sm"><span className="font-mono text-[13px]">{host}</span> {n} request{n > 1 ? "s" : ""}</li>)}
          </ul>
          <p className="text-sm text-muted">X Layer nodes (or a TapeKit gateway) supply the package. An Ethereum node answers claim status and simulations. Nothing else.</p>
        </section>

        <section className="my-7">
          <h2 className="mb-3 text-[22px] font-semibold">Use your own nodes</h2>
          <p>If public nodes are busy or blocked, add your own X Layer or Ethereum RPC URLs, or a mirror (any copy of the package folder). They are used first, saved only in this browser, and everything they return is still checked.</p>
          <form id="nodes-form" className="mt-6 mb-2 flex flex-wrap gap-2.5" autoComplete="off" onSubmit={saveNodes}>
            <label htmlFor="xrpc" className="sr-only">X Layer RPC URL</label>
            <input id="xrpc" className={input} spellCheck={false} autoCapitalize="off" value={nodes.x} onChange={(e) => setNodes({ ...nodes, x: e.target.value })} placeholder="X Layer RPC URL (optional)" />
            <label htmlFor="erpc" className="sr-only">Ethereum RPC URL</label>
            <input id="erpc" className={input} spellCheck={false} autoCapitalize="off" value={nodes.e} onChange={(e) => setNodes({ ...nodes, e: e.target.value })} placeholder="Ethereum RPC URL (optional)" />
            <label htmlFor="mirror" className="sr-only">Mirror URLs (copies of the package folder), comma separated</label>
            <input id="mirror" className={input} spellCheck={false} autoCapitalize="off" value={nodes.m} onChange={(e) => setNodes({ ...nodes, m: e.target.value })} placeholder="Mirror URL(s) (optional)" />
            <button className={ghost} type="submit">Save and reload</button>
          </form>
        </section>

        <section className="my-7">
          <h2 className="mb-3 text-[22px] font-semibold">Check the whole archive yourself</h2>
          <p>Download all 65 trees (about 57 MB) from the package, rebuild every root on this device and ask Ethereum whether Blast&apos;s contract accepts each one.</p>
          <button id="verify-all" className={ghost} disabled={!loaded || verify.running} onClick={verifyAll}>Verify all 65 roots</button>
          <p id="verify-log" role="status" className={`font-mono text-[13px] break-all ${toneClass[verify.tone]}`}>{verify.text}</p>
        </section>
      </main>
      <footer className="mx-auto max-w-[980px] px-4 pb-10 text-sm text-muted">
        <p>Afterlight is open source (MIT). It is not affiliated with Blast, TapeOut or X Layer. Claims pay only the account or the wallets it approved; Afterlight never touches funds.</p>
      </footer>
    </>
  );
}
