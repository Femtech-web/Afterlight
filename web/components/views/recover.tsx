"use client";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { Hex } from "viem";
import { HEADER_BYTES, decodeBody, decodeHeader } from "@afterlight/core";
import { blastTree } from "@afterlight/blast";
import { getFile } from "../../lib/data.ts";
import { isRootAccepted } from "../../lib/eth.ts";
import { parseAddresses, store } from "../../lib/app.ts";
import { useLive } from "../app.tsx";
import { Results } from "../lookup.tsx";
import { Code, Disclosure, EXAMPLE, field, ghostBtn, primaryBtn } from "../ui.tsx";

const toneClass = { ok: "ok text-ok", bad: "bad text-bad", warn: "warn text-warn", "": "" } as const;

async function downloadEmergencyPage() {
  const r = await fetch("recover.html");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([await r.arrayBuffer()], { type: "text/html" }));
  a.download = "afterlight-emergency-recovery.html";
  a.click();
}

export function Recover({ example }: { example: boolean }) {
  const { loaded, loadError, trust, net, refreshNetwork } = useLive();
  const [pkg, setPkg] = useState<"blast" | "polygon">("blast");
  const [address, setAddress] = useState("");
  const [query, setQuery] = useState<{ n: number; addresses: string[] } | { error: string } | null>(null);
  const [nodes, setNodes] = useState({ x: "", e: "", m: "" });
  const [verify, setVerify] = useState<{ text: string; tone: "" | "ok" | "bad"; running: boolean }>({ text: "", tone: "", running: false });
  const [download, setDownload] = useState("");

  const submit = useCallback((text: string) => {
    const p = parseAddresses(text);
    setQuery((q) => ("error" in p ? p : { n: (q && "n" in q ? q.n : 0) + 1, addresses: p.addresses }));
  }, []);

  useEffect(() => {
    setNodes({ x: store("afterlight.xrpc") ?? "", e: store("afterlight.erpc") ?? "", m: store("afterlight.mirror") ?? "" });
    const q = example ? EXAMPLE : new URLSearchParams(location.search).get("address");
    if (q) { setAddress(q); submit(q); }
  }, [example, submit]);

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

  return (
    <>
      <section className="pt-8">
        <h1 className="mb-3 text-[clamp(30px,5vw,44px)] leading-tight font-bold">Recover</h1>
        <ol className="m-0 flex list-none flex-wrap gap-x-6 gap-y-1 p-0 text-[15px]" aria-label="How recovery works">
          {[["Discover", "find what an address can claim"], ["Verify", "your device rebuilds the proof; Ethereum checks it"], ["Preserve", "keep a 2 KB recovery capsule"], ["Recover", "send the claim from your own wallet"]].map(([t, d], i) => (
            <li key={t}><b className="text-accent">{i + 1} · {t}</b> <span className="text-muted">{d}</span></li>
          ))}
        </ol>

        <fieldset className="mt-6 flex flex-wrap gap-2 border-0 p-0">
          <legend className="mb-2 text-sm text-muted">Recovery package</legend>
          {([["blast", "Blast L2", "complete"], ["polygon", "Polygon zkEVM", "partial"]] as const).map(([id, name, status]) => (
            <label key={id} className={`cursor-pointer rounded-full border px-4 py-2 ${pkg === id ? "border-accent" : "border-line"}`}>
              <input type="radio" name="pkg" className="sr-only" checked={pkg === id} onChange={() => setPkg(id)} />
              <b>{name}</b> <span className={status === "complete" ? "text-ok" : "text-warn"}>· {status}</span>
            </label>
          ))}
        </fieldset>
      </section>

      {pkg === "polygon" ? (
        <section className="my-6 max-w-[800px]">
          <p><b>Polygon zkEVM is partially supported.</b> Its exits are paid by Polygon&apos;s bridge contract on Ethereum. Afterlight cannot yet look up every account in this page; what works today:</p>
          <ul className="list-disc pl-6">
            <li><b>Preserve now:</b> while Polygon&apos;s claim API still answers (until 31 December 2027), save your exits as a personal capsule. Afterlight checks every exit against the root recorded on Ethereum before saving it.</li>
            <li><b>Claim later, with Ethereum only:</b> the capsule rebuilds the claim and simulates it, without Polygon&apos;s site, API or RPCs. Anyone may send it; the bridge pays the destination in the exit.</li>
          </ul>
          <Code>{`node afterlight.mjs zkevm-preserve 0xYourAddress --out my-zkevm-exits.json
node afterlight.mjs zkevm-claim my-zkevm-exits.json`}</Code>
          <p className="text-sm text-muted"><code>afterlight.mjs</code> is in this package (Node 22, no install). Polygon&apos;s bridge contracts are upgradeable by Polygon&apos;s governance and Afterlight cannot extend any contract deadline. Details on the <a className="underline" href="#/protocols">Protocols</a> page.</p>
        </section>
      ) : (
        <>
          <section className="my-6">
            <form id="form" className="flex flex-wrap gap-2.5" autoComplete="off" onSubmit={(ev) => { ev.preventDefault(); submit(address); }}>
              <label htmlFor="address" className="sr-only">Address that held funds on Blast (several can be separated by spaces or commas)</label>
              <input id="address" className={field} spellCheck={false} autoCapitalize="off" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="0x… address that held funds on Blast (or several)" />
              <button className={primaryBtn} type="submit">Check</button>
            </form>
            <p className="mt-3 text-sm text-muted">
              No address? <button className="cursor-pointer text-accent underline" onClick={() => { setAddress(EXAMPLE); submit(EXAMPLE); }}>Use a real Blast account as an example</button>: its claim is checked and simulated read-only; only its owner can ever claim it.
              {" "}No wallet is needed to check. Afterlight never asks for a seed phrase or private key and never holds funds. Only an Ethereum node sees the address, for the status check.
            </p>
            <ul id="trust" className="checks my-3 grid list-none gap-1 p-0 text-sm">
              {trust.map((t) => <li key={t.text} className={toneClass[t.tone]}>{t.text}</li>)}
            </ul>
          </section>

          <section id="results" aria-live="polite" className="my-6">
            {loadError ? <p className="bad text-bad">Could not load the recovery package: {loadError}</p>
              : query && "error" in query ? <p className="bad text-bad">{query.error}</p>
              : query && !loaded ? <p className="text-muted">Loading the recovery package; your lookup starts as soon as it is checked…</p>
              : query && loaded ? <Results key={query.n} addresses={query.addresses} loaded={loaded} onChange={refreshNetwork} />
              : null}
          </section>
        </>
      )}

      <section className="my-8">
        <Disclosure summary="If this page is slow, blocked or gone">
          <ul className="list-disc pl-6">
            <li><b>Lightweight page</b> (123 KB, no framework, same checks): <a className="underline" href="recover.html">open it</a>, or through a TapeKit gateway use <code>/?lite</code>. <button className="cursor-pointer text-accent underline" onClick={() => downloadEmergencyPage().then(() => setDownload("Saved. Open the file in any browser; it reads the package from X Layer and checks it against the seal."), (e) => setDownload(`Could not download: ${(e as Error).message}`))}>Download it to keep</button>{download ? <span className="block text-sm text-muted">{download}</span> : null}</li>
            <li><b>A saved copy of this page</b> works too: it falls back to reading X Layer directly, then the Lifeboat.</li>
            <li><b>A recovery capsule</b> (saved from a claim above) needs only Ethereum: <code>node afterlight.mjs capsule FILE</code>.</li>
            <li><b>Without any page</b>: the 11 KB reader rebuilds the whole package from X Layer; see <a className="underline" href="#/lifeboat">Lifeboat</a> and <a className="underline" href="#/docs/recover">the recovery guide</a>.</li>
          </ul>
        </Disclosure>
        <Disclosure summary="Use your own nodes or a mirror">
          <p>If public nodes are busy or blocked, add your own X Layer or Ethereum RPC URLs, or a mirror (any copy of the package folder). They are used first, saved only in this browser, and everything they return is still checked.</p>
          <form id="nodes-form" className="mt-3 flex flex-wrap gap-2.5" autoComplete="off" onSubmit={saveNodes}>
            <label htmlFor="xrpc" className="sr-only">X Layer RPC URLs, comma separated</label>
            <input id="xrpc" className={field} spellCheck={false} autoCapitalize="off" value={nodes.x} onChange={(e) => setNodes({ ...nodes, x: e.target.value })} placeholder="X Layer RPC URL(s)" />
            <label htmlFor="erpc" className="sr-only">Ethereum RPC URL</label>
            <input id="erpc" className={field} spellCheck={false} autoCapitalize="off" value={nodes.e} onChange={(e) => setNodes({ ...nodes, e: e.target.value })} placeholder="Ethereum RPC URL" />
            <label htmlFor="mirror" className="sr-only">Mirror URLs (copies of the package folder), comma separated</label>
            <input id="mirror" className={field} spellCheck={false} autoCapitalize="off" value={nodes.m} onChange={(e) => setNodes({ ...nodes, m: e.target.value })} placeholder="Mirror URL(s)" />
            <button className={ghostBtn} type="submit">Save and reload</button>
          </form>
        </Disclosure>
        <Disclosure summary="What this page depends on">
          <div className="walkaway">
            <p>Hosts contacted so far, read from your browser&apos;s own network log: <b id="blast-contacted" className={net.blast ? "bad text-bad" : "ok text-ok"}>{net.blast ? "blast.io WAS contacted" : "blast.io: never contacted"}</b></p>
            <ul id="network" className="flex list-none flex-wrap gap-2 p-0">
              {net.hosts.map(([host, n]) => <li key={host} className="rounded-full border border-line px-3 py-1 text-sm"><span className="font-mono text-[13px]">{host}</span> {n} request{n > 1 ? "s" : ""}</li>)}
            </ul>
            <p className="text-sm text-muted">X Layer nodes (or a TapeKit gateway) supply the package. An Ethereum node answers claim status and simulations. Nothing else.</p>
          </div>
        </Disclosure>
        <Disclosure summary="Check the whole archive yourself">
          <p>Download all 65 trees (about 57 MB), rebuild every root on this device and ask Ethereum whether Blast&apos;s contract accepts each one.</p>
          <button id="verify-all" className={ghostBtn} disabled={!loaded || verify.running} onClick={verifyAll}>Verify all 65 roots</button>
          <p id="verify-log" role="status" className={`font-mono text-[13px] break-all ${toneClass[verify.tone]}`}>{verify.text}</p>
        </Disclosure>
      </section>
    </>
  );
}
