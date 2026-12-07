"use client";
import { useLive } from "../app.tsx";
import { Section, primaryBtn, ghostBtn } from "../ui.tsx";
import { short } from "../../lib/app.ts";

export const PACKAGES = [
  { name: "Blast L2", status: "Complete", tone: "text-ok", what: "Every one of Blast's 2,212,140 claim records, the recovery app, CLI and SDK, published on X Layer. Proofs are rebuilt on your device and Blast's BlastExit contract on Ethereum pays.", where: "#/recover" },
  { name: "Polygon zkEVM", status: "Partial", tone: "text-warn", what: "All 62,258 ordinary withdrawals made before the shutdown certificate were rebuilt from public bridge logs and match the root Ethereum recorded; 13,271 are still unclaimed. Not yet searchable in this app. Shutdown-certificate payouts need Polygon's list (or a full chain replay); until then, save a personal capsule with the CLI while Polygon's claim API answers.", where: "#/protocols" },
  { name: "MerkleDistributor (Uniswap-style)", status: "Adapter demonstrated", tone: "text-muted", what: "Built independently from our specification alone and passing every end-to-end check on a local chain. No live package is published.", where: "#/protocols" },
  { name: "Your protocol", status: "Build with the SDK", tone: "text-muted", what: "Any protocol whose claims are paid by a contract on a surviving chain against a published claim list can add an adapter, without changing Afterlight's core.", where: "#/protocols" },
];

export function Home() {
  const { loaded, money, trust } = useLive();
  const files = loaded ? loaded.manifest.files.length + loaded.manifest.claimSets.reduce((n, s) => n + s.segments.length + (s.redeemerIndex?.length ?? 0), 0) + 1 : null;
  const records = loaded ? loaded.manifest.claimSets.reduce((n, s) => n + s.segments.reduce((m, g) => m + g.leaves, 0), 0) : 2_212_140;
  const sealed = trust.find((t) => t.tone === "ok" && t.text.startsWith("Sealed"));
  return (
    <>
      <section className="pt-10 pb-4">
        <p className="mb-2 font-semibold text-accent">Recovery infrastructure for chains and apps that shut down</p>
        <h1 className="mb-[18px] text-[clamp(36px,6.5vw,64px)] leading-[1.03] font-bold tracking-[-.02em]">The chain is gone.<br />Your claim isn&apos;t.</h1>
        <p className="max-w-[760px] text-[19px]">
          When a blockchain or app shuts down, people&apos;s money is often still claimable on Ethereum, but only with data and a website that its operator stops running. Afterlight preserves the data, the proofs and the recovery app itself on X Layer through TapeOut, so anyone can still check and claim, with no server and nobody&apos;s permission.
        </p>
        <div className="mt-7 flex flex-wrap gap-3">
          <a className={primaryBtn} href="#/recover">Find and recover my assets</a>
          <a className={ghostBtn} href="#/recover/example">Try it with a real Blast account (read-only)</a>
        </div>
      </section>

      <section aria-label="Live figures" className="my-10 grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-5 border-y border-line py-6">
        <div>
          <p className="m-0 text-[26px] font-bold">{money ? `${money.eth} ETH + ${money.dai} DAI` : "…"}</p>
          <p className="m-0 text-sm text-muted">still held by Blast&apos;s recovery contracts on Ethereum, payable only with these proofs{money ? ` (live, block ${money.block.toLocaleString("en-US")})` : ""}. Not money recovered by Afterlight.</p>
        </div>
        <div>
          <p className="m-0 text-[26px] font-bold">{records.toLocaleString("en-US")} records</p>
          <p className="m-0 text-sm text-muted">every Blast claim record, in 65 Merkle trees whose roots Blast&apos;s contract accepts</p>
        </div>
        <div>
          <p className="m-0 text-[26px] font-bold">{files ? `${files} files` : "…"} on X Layer</p>
          <p className="m-0 text-sm text-muted">{loaded ? `this app, the data, a CLI, an SDK and the docs, under one manifest ${short(loaded.manifestSha256)} · ${sealed ? "sealed" : "not sealed yet"}` : "loading the package from X Layer…"}</p>
        </div>
      </section>

      <Section kicker="The first complete case" title="Blast L2 shut down on 4 November 2026">
        <p className="max-w-[780px]">Blast&apos;s BlastExit contracts on Ethereum gave up all admin control and pay any valid claim forever. But a claim needs a Merkle proof, and the records behind those proofs were served only by blast.io. Afterlight mirrored all of them, checked every tree against the roots Blast&apos;s contract accepts, and published them with the recovery app on X Layer. Blast is where we proved the idea end to end; the architecture is not specific to it.</p>
      </Section>

      <Section kicker="Why TapeOut" title="The app and its data live on chain, not on a server">
        <ol className="grid list-none grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-3 p-0 text-[15px]">
          {[
            ["Stored on X Layer", "TapeOut DeWEB stores every file of the package on X Layer; TapeKit checks each byte against its on-chain SHA-256."],
            ["Owned by no one", "Afterlight has its own TapeOut processor. Once sealed, a contract holds it that can never write, so the files cannot change."],
            ["Survives its own host", "The Lifeboat lists the immutable chunk contracts behind every file, so the package can be rebuilt even if the registry or gateway changes or disappears."],
            ["Paid on Ethereum", "Your device rebuilds the proof; the protocol's own contract on Ethereum decides and pays. Afterlight is never in the payment path."],
          ].map(([t, d]) => <li key={t} className="border-l-2 border-accent pl-3"><b className="block">{t}</b><span className="text-muted">{d}</span></li>)}
        </ol>
      </Section>

      <Section kicker="Recovery packages" title="What works today">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[15px]">
            <thead><tr className="text-left text-sm text-muted"><th className="border-b border-line py-2 pr-4 font-semibold">Package</th><th className="border-b border-line py-2 pr-4 font-semibold">Status</th><th className="border-b border-line py-2 font-semibold">What that means</th></tr></thead>
            <tbody>
              {PACKAGES.map((p) => (
                <tr key={p.name}>
                  <td className="border-b border-line py-3 pr-4 align-top font-semibold"><a className="underline" href={p.where}>{p.name}</a></td>
                  <td className={`border-b border-line py-3 pr-4 align-top font-semibold whitespace-nowrap ${p.tone}`}>{p.status}</td>
                  <td className="border-b border-line py-3 align-top text-muted">{p.what}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section kicker="Who it is for" title="One project, five ways in">
        <ul className="m-0 grid list-none gap-0 p-0">
          {[
            ["People with funds on a shut-down chain", "Look up an address, see what is claimable, keep a 2 KB recovery capsule and claim from your own wallet.", "#/recover", "Recover"],
            ["Wallet and app developers", "Add recovery discovery, proofs, unsigned transactions and capsules to your product with the SDK.", "#/developers", "Developers"],
            ["Protocols and ecosystems", "Preserve your users' recovery path before you shut down: data, adapter, package, TapeOut, seal.", "#/protocols", "Protocols"],
            ["TapeOut developers", "Give any TapeOut site a Lifeboat so it can be rebuilt without the registry or gateway.", "#/lifeboat", "Lifeboat"],
            ["Reviewers and judges", "Run the Walkaway Test and the tamper checks yourself, live, and read the evidence.", "#/proof", "Check our claims"],
          ].map(([who, what, href, cta]) => (
            <li key={who} className="grid gap-1 border-b border-line py-4 md:grid-cols-[260px_1fr_auto] md:items-baseline md:gap-6">
              <b>{who}</b>
              <span className="text-muted">{what}</span>
              <a className="font-semibold text-accent underline" href={href}>{cta} →</a>
            </li>
          ))}
        </ul>
      </Section>
    </>
  );
}
