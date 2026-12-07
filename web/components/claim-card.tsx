"use client";
import { useEffect, useState, type ReactNode } from "react";
import type { Hex } from "viem";
import { bytesToHex } from "@afterlight/core";
import { checkClaimTx } from "@afterlight/blast";
import type { Claim, Loaded } from "../lib/data.ts";
import { claimCalldata, connectWallet, isClaimed, isRootAccepted, sendWithWallet, simulateClaim, waitForReceipt, type Simulation } from "../lib/eth.ts";
import { capsuleOf, dai, eth, serial, short } from "../lib/app.ts";

type Tone = "wait" | "ok" | "bad";
const toneText = { wait: "text-muted", ok: "text-ok", bad: "text-bad" } as const;

export function Check({ label, tone, detail }: { label: ReactNode; tone: Tone; detail?: string }) {
  return (
    <li className={`${tone} grid grid-cols-[18px_1fr] items-baseline gap-x-2.5`}>
      <span className={`mark font-bold ${toneText[tone]}`} role="img" aria-label={tone === "ok" ? "Passed" : tone === "bad" ? "Failed" : "Checking"}>{tone === "ok" ? "✓" : tone === "bad" ? "✕" : "…"}</span>
      <span>{label}{detail ? <small className="block font-mono text-[13px] text-muted break-all">{detail}</small> : null}</span>
    </li>
  );
}

const button = "rounded-full border px-[18px] py-[11px] cursor-pointer disabled:cursor-not-allowed disabled:opacity-45";
export const ghost = `${button} border-line bg-transparent text-ink hover:border-muted`;
export const primary = `${button} border-accent bg-accent font-semibold text-accent-ink`;

function TxPanel({ c, data, hidden }: { c: Claim; data: Hex; hidden: boolean }) {
  const [copied, setCopied] = useState(false);
  const account = bytesToHex(c.record.account);
  return (
    <div className="tx mt-3.5 border-t border-dashed border-line pt-3" hidden={hidden}>
      <p>
        In plain words: this asks Blast&apos;s BlastExit contract on Ethereum mainnet to pay the {eth(c.record.a)} ETH and {dai(c.record.b)} DAI recorded for {short(account)}. The wallet that sends it receives the funds, and Blast&apos;s contract only accepts it from {c.record.list.length ? `${short(account)} or one of its ${c.record.list.length} approved redeemers` : short(account)}. It sends no ETH (value 0), grants no approval and calls no other contract.
      </p>
      <dl className="grid grid-cols-[90px_1fr] gap-x-3 gap-y-1.5">
        <dt className="text-muted">Network</dt><dd className="m-0">Ethereum mainnet (chain 1)</dd>
        <dt className="text-muted">To</dt><dd className="m-0 font-mono text-[13px] break-all">{c.set.contract} (Blast&apos;s BlastExit)</dd>
        <dt className="text-muted">Value</dt><dd className="m-0">0</dd>
        <dt className="text-muted">Data</dt><dd className="m-0 max-h-[120px] overflow-auto font-mono text-[13px] break-all">{data}</dd>
      </dl>
      <button className={`${ghost} mt-2`} onClick={() => navigator.clipboard?.writeText(data).then(() => setCopied(true))}>{copied ? "Copied" : "Copy data"}</button>
    </div>
  );
}

interface Live { accepted: boolean; claimed: boolean; sim?: Simulation }

export function ClaimCard({ c, owner, loaded }: { c: Claim; owner: Hex; loaded: Loaded }) {
  const data = claimCalldata(c);
  const account = bytesToHex(c.record.account) as Hex;
  const redeemers = c.record.list.map(bytesToHex);
  const ethSymbol = c.set.assets.find((a) => a.field === "a")!.symbol;
  const [live, setLive] = useState<Live | null>(null);
  const [showTx, setShowTx] = useState(false);
  const [note, setNote] = useState<{ tone: "muted" | "ok" | "bad"; body: ReactNode } | null>(null);
  const [busy, setBusy] = useState(false);
  const [forged, setForged] = useState<{ label: string; sim: Simulation }[] | null>(null);

  useEffect(() => {
    let gone = false;
    serial(async () => {
      const [accepted, claimed] = await Promise.all([isRootAccepted(c.set.contract, c.root), isClaimed(c.set.contract, account)]);
      if (!gone) setLive({ accepted, claimed });
      if (claimed) return;
      const sim = await simulateClaim(c.set.contract, owner, data);
      if (!gone) setLive({ accepted, claimed, sim });
    }).catch((e) => !gone && setNote({ tone: "bad", body: `Ethereum could not be reached: ${(e as Error).message}` }));
    return () => { gone = true; };
  }, [c, owner, account, data]);

  async function claim() {
    setBusy(true);
    setNote({ tone: "muted", body: "Waiting for your wallet…" });
    let sent = false;
    try {
      const from = await connectWallet();
      if (![account, ...redeemers.map((r) => r.toLowerCase())].includes(from)) throw new Error(`Your wallet ${short(from)} is not this account or one of its listed redeemers; nothing was sent.`);
      const self = checkClaimTx({ chainId: 1, to: c.set.contract, value: 0, data }, from);
      if (!self.ok) throw new Error(`This page built a transaction that fails its own check (${self.problems.join("; ")}); nothing was sent.`);
      const again = await simulateClaim(c.set.contract, from, data);
      if (!again.ok) throw new Error(`Ethereum would reject this claim from ${short(from)} (${again.error}); nothing was sent.`);
      const hash = await sendWithWallet(from, c.set.contract, data);
      sent = true;
      setNote({ tone: "muted", body: <>Sent from {short(from)}, waiting for Ethereum: <span className="font-mono text-[13px] break-all">{hash}</span></> });
      const r = await waitForReceipt(hash);
      setNote({
        tone: r.status === "success" ? "ok" : "bad",
        body: <>{r.status === "success" ? `Claimed in block ${r.block.toLocaleString("en-US")}${r.confirmedBy < 2 ? " (one provider so far; check an explorer)" : ""}: ` : `Reverted in block ${r.block}: `}<span className="font-mono text-[13px] break-all">{hash}</span></>,
      });
    } catch (e) {
      setNote({ tone: "bad", body: (e as Error).message });
      if (!sent) setBusy(false);
    }
  }

  async function forge() {
    setForged([]);
    const flipped = [...c.proof];
    flipped[0] = `0x${(parseInt(flipped[0]!.slice(2, 4), 16) ^ 1).toString(16).padStart(2, "0")}${flipped[0]!.slice(4)}` as Hex;
    const other = loaded.manifest.claimSets.flatMap((s) => s.segments).find((s) => s.root !== c.root)!.root;
    const cases: [string, Hex, Hex][] = [
      ["Amount raised by 1 wei", claimCalldata({ ...c, record: { ...c.record, a: c.record.a + 1n } }), owner],
      ["One bit of the proof flipped", claimCalldata({ ...c, proof: flipped }), owner],
      ["Proof aimed at another tree's root", claimCalldata({ ...c, root: other as Hex }), owner],
      ["A root Blast never accepted", claimCalldata({ ...c, root: `0x${"ab".repeat(32)}` as Hex }), owner],
      ["Sent by a wallet that is not approved", data, "0x000000000000000000000000000000000000dEaD"],
    ];
    for (const [label, d, from] of cases) {
      const sim = await simulateClaim(c.set.contract, from, d);
      setForged((f) => [...(f ?? []), { label, sim }]);
    }
  }

  function saveCapsule() {
    const capsule = capsuleOf(c, loaded);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(capsule, null, 1)], { type: "application/json" }));
    a.download = `afterlight-capsule-${capsule.account}.json`;
    a.click();
  }

  const sim = live?.sim;
  const why = sim && !sim.ok
    ? sim.error === "ETHTransferFailed" ? " — this wallet cannot accept ETH, so it cannot claim; send the claim from the account or another listed redeemer"
      : sim.error === "InvalidRedeemer" ? " — this wallet is not allowed to claim for this account" : ""
    : "";

  return (
    <article className="claim my-4 rounded-card border border-line bg-panel p-5">
      <header className="flex flex-wrap items-baseline justify-between gap-3">
        <h3 className="m-0 text-[17px] font-semibold">{c.set.label}</h3>
        <span className="text-muted">tree {c.tree} · {c.leaves.toLocaleString("en-US")} accounts</span>
      </header>
      <div className="my-3.5 grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-4">
        <div className="flex flex-col gap-0.5">
          <small className="text-muted">Entitlement</small>
          <strong className="text-[22px]">{eth(c.record.a)} {ethSymbol}</strong>
          <strong className="text-[22px]">{dai(c.record.b)} DAI</strong>
        </div>
        <div className="status flex flex-col gap-0.5">
          {!live ? "Checking Ethereum…" : live.claimed ? (
            <><small className="text-muted">Status</small><strong className="done text-[22px] text-muted">Already claimed</strong><span>Remaining: 0 · claimed {eth(c.record.a)} ETH + {dai(c.record.b)} DAI</span></>
          ) : (
            <><small className="text-muted">Status</small><strong className="open text-[22px] text-accent">Unclaimed</strong><span>Remaining: {eth(c.record.a)} ETH + {dai(c.record.b)} DAI</span></>
          )}
        </div>
      </div>
      <p className="who">
        {redeemers.length
          ? `Can be claimed by this account or by ${redeemers.map(short).join(", ")} (approved in Blast's data; Blast may also have approved others on chain before giving up control). ETH and DAI go to whichever of them sends the claim.`
          : "Can be claimed only by this account itself; ETH and DAI go to it."}
      </p>
      <ul className="checks my-3 grid list-none gap-1.5 p-0">
        <Check label="Data matches the package manifest (SHA-256)" tone="ok" />
        <Check label="Proof rebuilt on this device from the archive" tone={c.verifiedLocally ? "ok" : "bad"} detail={short(c.root)} />
        <Check label="Root accepted by Blast's contract on Ethereum" tone={!live ? "wait" : live.accepted ? "ok" : "bad"} detail={live ? `roots(${short(c.root)}) = ${live.accepted}` : undefined} />
        {live?.claimed ? <Check label="Nothing left to claim for this account" tone="ok" />
          : !sim ? <Check label="Ethereum simulation of this claim" tone="wait" />
          : <Check label={sim.ok ? `Ethereum would pay ${eth(c.record.a)} ETH + ${dai(c.record.b)} DAI` : `Simulation reverted: ${sim.error}${why}`} tone={sim.ok ? "ok" : "bad"} detail={`eth_call from ${short(owner)}, nothing sent`} />}
      </ul>
      <div className="mt-2 flex flex-wrap gap-2.5">
        <button className={primary} disabled={busy || !live?.accepted || !sim?.ok} onClick={claim}>Claim with my wallet</button>
        <button className={ghost} aria-expanded={showTx} onClick={() => setShowTx((s) => !s)}>Show unsigned transaction</button>
        <button className={ghost} title="About 2 KB. Works with Ethereum alone, even if X Layer and every copy of Afterlight are unreachable." onClick={saveCapsule}>Save recovery capsule</button>
        <button className={ghost} disabled={forged !== null} onClick={forge}>Try a forged claim</button>
      </div>
      <TxPanel c={c} data={data} hidden={!showTx} />
      {note ? <p role="status" className={note.tone === "ok" ? "ok text-ok" : note.tone === "bad" ? "bad text-bad" : "text-muted"}>{note.body}</p> : null}
      {forged ? (
        <>
          <h4 className="mt-4 mb-1 font-semibold">Forged claims, simulated on Ethereum (all must fail)</h4>
          <ul className="checks forged my-3 grid list-none gap-1.5 p-0">
            {forged.map((f) => <Check key={f.label} label={f.label} tone={f.sim.ok ? "bad" : "ok"} detail={f.sim.ok ? "accepted — this should never happen" : `rejected: ${f.sim.error}`} />)}
          </ul>
        </>
      ) : null}
    </article>
  );
}
