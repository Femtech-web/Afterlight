"use client";
import { useState } from "react";
import type { Hex } from "viem";
import { canonicalJson } from "@afterlight/core";
import { checkClaimTx } from "@afterlight/blast";
import { assess, discover } from "@afterlight/sdk/adapter";
import { blastAdapter } from "@afterlight/sdk/blast";
import { openPackage } from "@afterlight/sdk/package";
import { getFile, gunzip, type Loaded } from "../../lib/data.ts";
import { ethReader } from "../../lib/eth.ts";
import { useLive } from "../app.tsx";
import { Code, Disclosure, EXAMPLE, REPO, Section, field, ghostBtn, primaryBtn } from "../ui.tsx";

const SNIPPET = `import { openPackage, discover, assess, blastAdapter, checkClaimTx } from "./afterlight-sdk.mjs";

// Any copy of the package: X Layer, the Lifeboat, a mirror or a folder. Every file is checked
// against the manifest's SHA-256 before the SDK uses it.
const pkg = await openPackage(readFile, gunzip);

// 1. Discover: entitlements in Blast's snapshot (local), with live status if you pass an Ethereum reader.
const [result] = await discover(blastAdapter, pkg, [address], eth);
const entitlement = result.found[0].entitlement;

// 2. Verify and prepare: trusted contract, chain, code, sender; then a simulation from the sender.
const a = await assess(blastAdapter, entitlement, eth, sender);

// 3. Preserve: a 2 KB capsule that works with Ethereum alone.
const capsule = blastAdapter.toCapsule(entitlement);

// 4. Before the wallet signs: refuse any change to destination, value, chain, proof or sender.
const check = checkClaimTx(a.transaction, sender);`;

const json = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x), 1);

// readFile for openPackage: the manifest is re-serialised canonically (it must be canonical, so the bytes are exact);
// every other file comes through the page's verified loader.
function reader(l: Loaded) {
  const shas = new Map<string, `0x${string}`>([
    ...l.manifest.files.map((f) => [f.path, f.sha256] as [string, `0x${string}`]),
    ...l.manifest.claimSets.flatMap((s) => [...s.segments, ...(s.redeemerIndex ?? [])].map((f) => [f.path, f.sha256] as [string, `0x${string}`])),
  ]);
  return async (path: string) => (path === "afterlight.json" ? new TextEncoder().encode(canonicalJson(l.manifest)) : getFile(l, path, shas.get(path)!));
}

interface Step { title: string; ms: number; out: string; ok: boolean }

export function Developers() {
  const { loaded } = useLive();
  const [address, setAddress] = useState(EXAMPLE);
  const [steps, setSteps] = useState<Step[]>([]);
  const [running, setRunning] = useState(false);
  const [capsule, setCapsule] = useState<string | null>(null);

  async function run() {
    if (!loaded) return;
    setRunning(true);
    setSteps([]);
    setCapsule(null);
    const eth = ethReader();
    const step = async <T,>(title: string, f: () => Promise<T>, show: (v: T) => unknown) => {
      const t0 = performance.now();
      try {
        const v = await f();
        setSteps((s) => [...s, { title, ms: Math.round(performance.now() - t0), out: json(show(v)), ok: true }]);
        return v;
      } catch (e) {
        setSteps((s) => [...s, { title, ms: Math.round(performance.now() - t0), out: (e as Error).message, ok: false }]);
        throw e;
      }
    };
    try {
      const pkg = await step("openPackage(readFile, gunzip)", () => openPackage(reader(loaded), (gz) => gunzip(gz)), (p) => ({ manifestSha256: p.manifestSha256, claimSets: p.manifest.claimSets.map((s) => s.id) }));
      const [d] = await step(`discover(blastAdapter, pkg, ["${address.slice(0, 10)}…"], eth)`, () => discover(blastAdapter, pkg, [address as Hex], eth), (r) => r.map((x) => ({ address: x.address, error: x.error, found: x.found.map((f) => ({ role: f.role, account: f.entitlement.account, assets: f.entitlement.assets.map((a) => `${a.amount} wei ${a.symbol}`), senders: f.entitlement.senders, status: f.status })) })));
      const e = d?.found[0]?.entitlement;
      if (!e) { setSteps((s) => [...s, { title: "No entitlement for this address", ms: 0, out: "Nothing to prepare. Try the example address.", ok: true }]); return; }
      const sender = (d.found[0]!.role === "account" ? e.account : address) as Hex;
      const a = await step("assess(blastAdapter, entitlement, eth, sender)", () => assess(blastAdapter, e, eth, sender), (r) => ({ transaction: r.transaction, sender: r.sender, status: r.status, simulation: r.simulation }));
      const c = await step("blastAdapter.toCapsule(entitlement)", async () => blastAdapter.toCapsule(e), (r) => r);
      setCapsule(json(c));
      await step("checkClaimTx(transaction, sender)", async () => checkClaimTx({ ...a.transaction, value: 0 }, sender), (r) => ({ ok: r.ok, problems: r.problems }));
    } catch {} finally {
      setRunning(false);
    }
  }

  return (
    <>
      <section className="pt-8">
        <h1 className="mb-3 text-[clamp(30px,5vw,44px)] leading-tight font-bold">Build recovery into your wallet or app</h1>
        <p className="max-w-[780px] text-[18px]">The Afterlight SDK lets a wallet tell its users about money they can still recover, prove it on their device, prepare the exact transaction and save a capsule, with no Afterlight server involved. Every file it reads is checked against the package manifest; every transaction is checked before the wallet signs.</p>
      </section>

      <Section title="Run the SDK in this page" kicker="A working wallet integration">
        <p className="max-w-[780px] text-muted">This runs the real SDK code below against the package this page loaded from X Layer and against Ethereum. Nothing is hardcoded and nothing is signed or sent.</p>
        <div className="grid gap-5 lg:grid-cols-2">
          <div>
            <form className="flex flex-wrap gap-2.5" onSubmit={(ev) => { ev.preventDefault(); run(); }}>
              <label htmlFor="sdk-address" className="sr-only">Address</label>
              <input id="sdk-address" className={field} spellCheck={false} value={address} onChange={(e) => setAddress(e.target.value.trim())} />
              <button className={primaryBtn} type="submit" disabled={!loaded || running}>{running ? "Running…" : loaded ? "Run" : "Loading package…"}</button>
            </form>
            <ol className="mt-4 list-none p-0">
              {steps.map((s, i) => (
                <li key={i} className="mb-3">
                  <p className="m-0 font-mono text-[13px]"><span className={s.ok ? "text-ok" : "text-bad"}>{s.ok ? "✓" : "✕"}</span> {s.title} <span className="text-muted">· {s.ms} ms</span></p>
                  <pre className="m-0 mt-1 max-h-56 overflow-auto rounded-card border border-line bg-bg p-2 font-mono text-[12px]">{s.out}</pre>
                </li>
              ))}
            </ol>
            {capsule ? <button className={ghostBtn} onClick={() => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([capsule], { type: "application/json" })); a.download = "afterlight-capsule.json"; a.click(); }}>Download this capsule</button> : null}
          </div>
          <Code label="what runs (afterlight-sdk.mjs)">{SNIPPET}</Code>
        </div>
      </Section>

      <Section title="Install" kicker="No backend, no API key">
        <ul className="list-disc pl-6">
          <li><b>npm:</b> <code>npm install afterlight-sdk</code> (version 1.0.0, no dependencies; the example is in <code>node_modules/afterlight-sdk/examples/</code>).</li>
          <li><b>From the package on X Layer</b> (no npm, no GitHub): the SDK is published with the data as <a className="underline" href="sdk/afterlight-sdk.mjs" download>sdk/afterlight-sdk.mjs</a>, one ES module for browsers and Node 22, plus a working example in <code>examples/</code>. Get the whole package with the 11 KB reader (<a className="underline" href="#/lifeboat">Lifeboat</a>) or <code>node afterlight.mjs fetch</code>.</li>
          <li><b>Source:</b> <a className="underline" href={`${REPO}/tree/main/packages/sdk`} target="_blank" rel="noopener noreferrer">packages/sdk</a> (TypeScript, MIT).</li>
        </ul>
        <Code>{`# 1. Get the package from X Layer with the reader (see the Lifeboat page for the card values)
node lifeboat.mjs --processor 0xeb8fd696dB3659713FDfcd582D676ecFac688fc1 --manifest <manifest SHA-256> --out pkg
# 2. Run the wallet integration example against it: discover, verify, prepare, capsule, check
node pkg/examples/wallet-integration.mjs pkg ${EXAMPLE}`}</Code>
      </Section>

      <Section title="The interface" kicker="Reference">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[14px]">
            <tbody>
              {[
                ["openPackage(readFile, gunzip)", "Open any copy of a package; refuses a non-canonical manifest, unsafe paths and any file whose SHA-256 differs."],
                ["discover(adapter, pkg, addresses, eth?)", "Entitlements for many addresses at once, as the account or an approved sender; live status only if you pass an Ethereum reader."],
                ["assess(adapter, entitlement, eth, sender?)", "Trusted payout contract, chain, contract code, allowed sender, fresh status, then a simulation. Returns the unsigned transaction."],
                ["recover(adapter, pkg, address, eth)", "find + assess for every entitlement; one refusal does not hide the others."],
                ["adapter.toCapsule / fromCapsule", "A self-contained 2 KB record that can be checked and claimed with Ethereum alone."],
                ["checkClaimTx(tx, sender?)", "Offline check of a Blast claim transaction before signing."],
                ["blastAdapter, zkevmAdapter, RecoveryAdapter", "Built-in adapters and the interface a new protocol implements."],
              ].map(([fn, what]) => <tr key={fn}><td className="border-b border-line py-2 pr-4 align-top font-mono text-[13px] whitespace-nowrap">{fn}</td><td className="border-b border-line py-2 align-top text-muted">{what}</td></tr>)}
            </tbody>
          </table>
        </div>
        <p className="mt-3">Full guide: <a className="underline" href="#/docs/sdk">SDK installation and integration</a> · <a className="underline" href="#/docs/adapters">Recovery adapters</a> · <a className="underline" href="#/docs/format">Package format</a>.</p>
      </Section>

      <Disclosure summary="Privacy, for wallet builders">
        <p>Discovery is local: the package holds every record, so finding entitlements sends no address anywhere (the X Layer node or mirror only sees which of 64 trees is fetched). Live status asks an Ethereum node about the address, so a privacy-conscious wallet can call <code>discover</code> without a reader and check status only when the user asks. See <a className="underline" href="#/docs/outreach">discovery and outreach</a>.</p>
      </Disclosure>
    </>
  );
}
