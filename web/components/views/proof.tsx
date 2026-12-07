"use client";
import { useState, type ReactNode } from "react";
import type { Hex } from "viem";
import { bytesToHex, sha256Hex } from "@afterlight/core";
import { checkBlastCapsule, checkClaimTx } from "@afterlight/blast";
import { fromMirrors } from "@afterlight/engine/mirror";
import { createRpcPool } from "@afterlight/engine/rpc";
import { openLifeboat, recoverFile } from "@afterlight/engine/lifeboat";
import { assess } from "@afterlight/sdk/adapter";
import { blastAdapter } from "@afterlight/sdk/blast";
import { findClaims, getFile, type Claim, type Loaded } from "../../lib/data.ts";
import { claimCalldata, ethReader, isClaimed, isRootAccepted, simulateClaim } from "../../lib/eth.ts";
import { capsuleOf, eth, homeInfo, networkHosts, sealedLifeboat, short, xlayerRpcs } from "../../lib/app.ts";
import { useLive } from "../app.tsx";
import { Badge, EXAMPLE, REPO, Section, XLAYER_EXPLORER, ghostBtn, primaryBtn, type Evidence } from "../ui.tsx";

type Line = { ok: boolean | null; text: string };
type Check = { id: string; kind: Evidence; title: string; question: string; run: (l: Loaded, say: (x: Line) => void) => Promise<void> };

async function example(l: Loaded): Promise<Claim> {
  const [c] = await findClaims(l, EXAMPLE as Hex);
  if (!c) throw new Error("example account not found in the archive");
  return c;
}
const segmentOf = (l: Loaded, c: Claim) => c.set.segments.find((g) => g.tree === c.tree)!;

const CHECKS: Check[] = [
  {
    id: "claim", kind: "live", title: "Recover a real claim with Blast's website gone",
    question: "Can a real Blast account still be checked and claimed, using only this package and Ethereum?",
    run: async (l, say) => {
      const c = await example(l);
      say({ ok: c.verifiedLocally, text: `Proof for ${short(EXAMPLE)} rebuilt on this device from the archive (tree ${c.tree}, ${c.leaves.toLocaleString("en-US")} accounts)` });
      const [accepted, claimed] = await Promise.all([isRootAccepted(c.set.contract, c.root), isClaimed(c.set.contract, bytesToHex(c.record.account) as Hex)]);
      say({ ok: accepted, text: `Blast's contract on Ethereum accepts the rebuilt root: ${accepted}` });
      if (claimed) return say({ ok: true, text: "This account has since claimed; nothing is left (status read live)" });
      const sim = await simulateClaim(c.set.contract, EXAMPLE as Hex, claimCalldata(c));
      say({ ok: sim.ok, text: sim.ok ? `Ethereum would pay ${eth(c.record.a)} ETH to this account (eth_call; nothing sent)` : `Simulation reverted: ${sim.error}` });
      const net = networkHosts();
      say({ ok: !net.blast, text: net.blast ? "blast.io was contacted" : `blast.io never contacted; hosts used: ${net.hosts.map(([h]) => h).join(", ")}` });
    },
  },
  {
    id: "lifeboat", kind: "live", title: "Rebuild the package without SiteRegistry or the gateway",
    question: "If TapeOut's registry or gateway changed or vanished, could the original bytes still be retrieved?",
    run: async (l, say) => {
      const lb = await sealedLifeboat(l.manifestSha256);
      if (!lb) return say({ ok: null, text: "The package is not sealed yet, so no seal names its Lifeboat. Use the Lifeboat page with the values from the recovery card." });
      const rpc = createRpcPool(xlayerRpcs(), { maxBatch: 8 });
      const entries = await openLifeboat(rpc, lb.head, lb.indexSha256);
      say({ ok: true, text: `Seal ${short(lb.seal)} names Lifeboat ${short(lb.head)}; its index (${entries.length} files) matches the pinned SHA-256` });
      const m = await recoverFile(rpc, entries.find((e) => e.path === "afterlight.json")!);
      say({ ok: sha256Hex(m) === l.manifestSha256, text: `Manifest rebuilt from immutable chunk contracts with eth_getCode: ${sha256Hex(m) === l.manifestSha256 ? "identical to the one this page runs" : "DIFFERENT"}` });
    },
  },
  {
    id: "liar", kind: "browser", title: "A dishonest source answers first",
    question: "What if the first source this page asks returns altered bytes?",
    run: async (l, say) => {
      const c = await example(l);
      const seg = segmentOf(l, c);
      const real = await getFile(l, seg.path, seg.sha256);
      const fake = (async (url: string) => {
        const b = real.slice();
        if (url.startsWith("lying://")) b[b.length >> 1] = b[b.length >> 1]! ^ 1;
        return new Response(b);
      }) as unknown as typeof fetch;
      say({ ok: null, text: `Two simulated sources for the real file ${seg.path}: "lying://node-a" flips one byte, "honest://node-b" does not` });
      const got = await fromMirrors(["lying://node-a", "honest://node-b"], seg.path, seg.sha256, fake);
      say({ ok: !!got && sha256Hex(got) === seg.sha256.toLowerCase(), text: got ? "node-a's bytes failed the manifest's SHA-256 and were discarded; node-b's matched and were used" : "nothing usable" });
    },
  },
  {
    id: "forged", kind: "live", title: "Ethereum rejects altered claims",
    question: "If someone changes an amount, a proof or the root, will Blast's contract pay?",
    run: async (l, say) => {
      const c = await example(l);
      const flipped = [...c.proof];
      flipped[0] = `0x${(parseInt(flipped[0]!.slice(2, 4), 16) ^ 1).toString(16).padStart(2, "0")}${flipped[0]!.slice(4)}` as Hex;
      const other = l.manifest.claimSets.flatMap((s) => s.segments).find((s) => s.root !== c.root)!.root as Hex;
      const cases: [string, Hex, Hex][] = [
        ["Amount raised by 1 wei", claimCalldata({ ...c, record: { ...c.record, a: c.record.a + 1n } }), EXAMPLE as Hex],
        ["One bit of the proof flipped", claimCalldata({ ...c, proof: flipped }), EXAMPLE as Hex],
        ["Proof aimed at another tree's root", claimCalldata({ ...c, root: other }), EXAMPLE as Hex],
        ["A root Blast never accepted", claimCalldata({ ...c, root: `0x${"ab".repeat(32)}` as Hex }), EXAMPLE as Hex],
        ["Sent by a wallet that is not approved", claimCalldata(c), "0x000000000000000000000000000000000000dEaD"],
      ];
      for (const [label, data, from] of cases) {
        const r = await simulateClaim(c.set.contract, from, data);
        say({ ok: !r.ok, text: `${label}: ${r.ok ? "ACCEPTED (this should never happen)" : `rejected by Ethereum (${r.error})`}` });
      }
    },
  },
  {
    id: "tamper", kind: "browser", title: "Altered data is refused before it reaches Ethereum",
    question: "Does the page notice tampering on its own, without asking anyone?",
    run: async (l, say) => {
      const c = await example(l);
      const seg = segmentOf(l, c);
      const b = (await getFile(l, seg.path, seg.sha256)).slice();
      b[100] = b[100]! ^ 1;
      say({ ok: sha256Hex(b) !== seg.sha256.toLowerCase(), text: `One byte changed in ${seg.path}: SHA-256 ${short(sha256Hex(b))} ≠ manifest ${short(seg.sha256)}, file refused` });
      const tx = { chainId: 1, to: c.set.contract, value: 0, data: claimCalldata(c) };
      for (const [label, t] of [["destination swapped", { ...tx, to: "0x000000000000000000000000000000000000dEaD" }], ["1 wei of value added", { ...tx, value: 1 }], ["wrong chain", { ...tx, chainId: 10 }]] as const) {
        const r = checkClaimTx(t, EXAMPLE);
        say({ ok: !r.ok, text: `Claim transaction with ${label}: ${r.ok ? "accepted" : `refused (${r.problems[0]})`}` });
      }
    },
  },
  {
    id: "refuse", kind: "browser", title: "Safe refusal when the truth is not available",
    question: "If no honest source exists, or Ethereum cannot be reached, does it refuse rather than guess?",
    run: async (l, say) => {
      const c = await example(l);
      const seg = segmentOf(l, c);
      const real = await getFile(l, seg.path, seg.sha256);
      const liars = (async () => { const b = real.slice(); b[7] = b[7]! ^ 1; return new Response(b); }) as unknown as typeof fetch;
      const got = await fromMirrors(["lying://a", "lying://b"], seg.path, seg.sha256, liars);
      say({ ok: got === null, text: got === null ? "Every source lied: no file accepted, the lookup is refused" : "a forged file was accepted" });
      const down = { chainId: async () => { throw new Error("Ethereum unreachable"); }, call: async () => { throw new Error("Ethereum unreachable"); }, getCode: async () => { throw new Error("Ethereum unreachable"); } };
      const e = blastAdapter.fromCapsule(JSON.parse(JSON.stringify(capsuleOf(c, l))));
      const r = await assess(blastAdapter, e, down).then(() => "a transaction was prepared", (err) => `refused: ${(err as Error).message}`);
      say({ ok: r.startsWith("refused"), text: `Ethereum unreachable: ${r}; no claim offered` });
    },
  },
  {
    id: "capsule", kind: "live", title: "Recover from an independently preserved capsule",
    question: "If X Layer and every copy of Afterlight were unreachable, would a saved 2 KB file still work?",
    run: async (l, say) => {
      const c = await example(l);
      const text = JSON.stringify(capsuleOf(c, l), null, 1);
      say({ ok: true, text: `Capsule for ${short(EXAMPLE)}: ${text.length.toLocaleString("en-US")} bytes, no secret in it` });
      const parsed = JSON.parse(text);
      checkBlastCapsule(parsed);
      say({ ok: true, text: "Checked offline: Blast's contract, Blast's root for this tree, proof reaches it" });
      const a = await assess(blastAdapter, blastAdapter.fromCapsule(parsed), ethReader(), EXAMPLE as Hex);
      say({ ok: a.simulation.ok || a.status.claimed, text: a.status.claimed ? "Ethereum: already claimed" : a.simulation.ok ? "Ethereum would pay this claim, rebuilt from the capsule alone (eth_call; nothing sent)" : `Ethereum: ${(a.simulation as { reason: string }).reason}` });
    },
  },
];

function Run({ check, loaded }: { check: Check; loaded: Loaded | null }) {
  const [lines, setLines] = useState<Line[]>([]);
  const [state, setState] = useState<"idle" | "running" | "done">("idle");
  const go = async () => {
    if (!loaded) return;
    setLines([]);
    setState("running");
    try { await check.run(loaded, (x) => setLines((ls) => [...ls, x])); }
    catch (e) { setLines((ls) => [...ls, { ok: false, text: `Stopped: ${(e as Error).message}` }]); }
    setState("done");
  };
  return (
    <li id={`check-${check.id}`} className="border-b border-line py-5">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h3 className="m-0 text-[18px] font-semibold">{check.title}</h3>
        <Badge kind={check.kind} />
      </div>
      <p className="mt-1 mb-3 text-muted">{check.question}</p>
      <button className={ghostBtn} data-check={check.id} disabled={!loaded || state === "running"} onClick={go}>{state === "running" ? "Running…" : state === "done" ? "Run again" : loaded ? "Run" : "Loading package…"}</button>
      <ul className="mt-3 list-none p-0 text-[14px]" aria-live="polite">
        {lines.map((x, i) => <li key={i} className={x.ok === null ? "text-muted" : x.ok ? "ok text-ok" : "bad text-bad"}>{x.ok === null ? "·" : x.ok ? "✓" : "✕"} {x.text}</li>)}
      </ul>
    </li>
  );
}

const Fact = ({ label, children }: { label: string; children: ReactNode }) => <div className="border-b border-line py-2 md:grid md:grid-cols-[220px_1fr] md:gap-4"><dt className="text-muted">{label}</dt><dd className="m-0 font-mono text-[13px] break-all">{children}</dd></div>;

export function Proof() {
  const { loaded, trust } = useLive();
  const h = homeInfo();
  const runAll = () => { for (const c of CHECKS) (document.querySelector(`button[data-check="${c.id}"]`) as HTMLButtonElement | null)?.click(); };
  return (
    <>
      <section className="pt-8">
        <h1 className="mb-3 text-[clamp(30px,5vw,44px)] leading-tight font-bold">Don&apos;t trust us. Check.</h1>
        <p className="max-w-[780px] text-[18px]">The Walkaway Test: walk away from Blast&apos;s website, from Afterlight&apos;s own hosting and from honest infrastructure, and see what still works. Each check below runs now, in your browser, and says what kind of evidence it is: live on mainnet, an attack simulated in your browser against the real verification code, or a recorded experiment you can reproduce.</p>
        <button className={primaryBtn} disabled={!loaded} onClick={runAll}>{loaded ? "Run all live checks" : "Loading the package from X Layer…"}</button>
      </section>

      <ol className="mt-6 list-none p-0">{CHECKS.map((c) => <Run key={c.id} check={c} loaded={loaded} />)}</ol>

      <Section title="Recorded experiments you can reproduce" kicker="Evidence">
        <ul className="m-0 list-none p-0">
          {([
            ["fork", "Several failures at once", "SiteRegistry gone, a lying node asked first, a dead node, the only honest node slowed and rate-limited, blast.io, TapeOut's gateway and Afterlight's hosting blocked, the page opened from a saved file. Reader, CLI, this page and the emergency page all recover the claim; with no honest node, a deleted chunk or Ethereum unreachable, each refuses and says why. 8 of 8 checks.", "docs/results/lifeboat", "scripts/lifeboat/local-chain.ts, then scripts/lifeboat/combined-failure.ts"],
            ["sim", "Recovery at scale", "1,000 users while one node is down, one lies and the honest one is rate-limited: original reader 0%, current 97.1%, with one verified mirror 100% (median 4.8 s). 10,000 users with a mirror: 100%. Ethereum settlement capacity is modeled separately.", "docs/BENCHMARKS.md", "node --import tsx scripts/bench/mass-recovery.ts"],
            ["observed", "A stranger's cold start", "From two card values and any X Layer node: the 11 KB reader rebuilt all 114 files of release 1.0.0 in 77 s (81 s in a second clean run, with the reader taken from the GitHub Release), then the package's own CLI rebuilt all 65 trees and Ethereum accepted every root.", "docs/results/lifeboat", "node lifeboat.mjs --head … --index-sha … --out pkg && node pkg/afterlight.mjs verify --dir pkg"],
            ["observed", "The page through TapeOut, with Blast and Afterlight blocked", "A fresh browser recovered a real claim in 20.7 s through TapeKit's gateway with blast.io, GitHub and every Afterlight host blocked; all forged claims rejected.", "docs/results/walkaway", "node --import tsx scripts/walkaway/run.ts --preset mainnet --url https://1-2-494.tapekit.org/ --address 0x007f…6848"],
          ] as const).map(([kind, title, what, where, how]) => (
            <li key={title} className="border-b border-line py-4">
              <div className="flex flex-wrap items-baseline justify-between gap-3"><b>{title}</b><Badge kind={kind} /></div>
              <p className="my-1 text-muted">{what}</p>
              <p className="m-0 text-sm"><a className="underline" href={`${REPO}/tree/main/${where}`} target="_blank" rel="noopener noreferrer">Raw results</a> · reproduce: <code className="break-all">{how}</code></p>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Mainnet publication" kicker="Read live from X Layer">
        <dl className="m-0">
          <Fact label="TapeOut name">{h?.name ?? "—"} · <a className="underline" href="https://1-2-494.tapekit.org/" target="_blank" rel="noopener noreferrer">gateway</a></Fact>
          <Fact label="Processor (Afterlight's own)">{h ? <a className="underline" href={XLAYER_EXPLORER(h.processor)} target="_blank" rel="noopener noreferrer">{h.processor}</a> : "—"}</Fact>
          <Fact label="Container">{h ? <a className="underline" href={XLAYER_EXPLORER(h.container)} target="_blank" rel="noopener noreferrer">{h.container}</a> : "—"}</Fact>
          <Fact label="Manifest SHA-256 (this page)">{loaded?.manifestSha256 ?? "loading…"}</Fact>
          <Fact label="Seal">{trust.slice(1).map((t) => t.text).join(" ") || "reading…"}</Fact>
        </dl>
        <p className="mt-3 text-sm text-muted">Guarantees, evidence and limits: <a className="underline" href="#/docs/guarantees">claims ledger</a> · <a className="underline" href="#/docs/upgradeability">what sealing does and does not do</a>.</p>
      </Section>
    </>
  );
}
