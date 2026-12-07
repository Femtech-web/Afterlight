// The emergency recovery page: the same data, checks and transaction code as the main app (web/lib), without a
// framework, for old or constrained devices, slow links and auditing. web/build.mjs builds it into recover.html.
import type { Hex } from "viem";
import { bytesToHex } from "@afterlight/core";
import { checkClaimTx } from "@afterlight/blast";
import { accountsRedeemableBy, findClaims, type Claim, type Loaded } from "../lib/data.ts";
import { claimCalldata, connectWallet, isClaimed, isRootAccepted, sendWithWallet, simulateClaim, waitForReceipt } from "../lib/eth.ts";
import { applyOwnNodes, capsuleOf, dai, eth, load, parseAddresses, serial, short, store, trustLines } from "../lib/app.ts";

const $ = (id: string) => document.getElementById(id)!;
function h(tag: string, attrs: Record<string, string> = {}, ...kids: (Node | string | null)[]): HTMLElement {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  for (const k of kids) if (k != null) el.append(k);
  return el;
}
const btn = "rounded-full border border-line px-4 py-2.5 disabled:opacity-45";
const check = (label: string, ok: boolean | null, detail = "") =>
  h("li", { class: ok === null ? "text-muted" : ok ? "ok text-ok" : "bad text-bad" }, `${ok === null ? "…" : ok ? "✓" : "✕"} ${label}`, detail ? h("small", { class: "block font-mono text-[12px] text-muted break-all" }, detail) : null);

let loaded: Loaded;

async function card(c: Claim, owner: Hex): Promise<HTMLElement> {
  const account = bytesToHex(c.record.account) as Hex;
  const redeemers = c.record.list.map(bytesToHex);
  const data = claimCalldata(c);
  const checks = h("ul", { class: "checks my-3 grid gap-1 list-none p-0" }, check("Proof rebuilt on this device from the archive", c.verifiedLocally, short(c.root)));
  const status = h("p", { class: "text-muted" }, "Checking Ethereum…");
  const claimBtn = h("button", { class: `${btn} border-accent bg-accent font-semibold text-accent-ink`, disabled: "" }, "Claim with my wallet") as HTMLButtonElement;
  const txBtn = h("button", { class: btn, "aria-expanded": "false" }, "Show unsigned transaction");
  const saveBtn = h("button", { class: btn }, "Save recovery capsule");
  const tx = h("div", { class: "tx mt-3 border-t border-dashed border-line pt-3", hidden: "" },
    h("p", {}, `Plain words: asks Blast's BlastExit contract on Ethereum to pay ${eth(c.record.a)} ETH and ${dai(c.record.b)} DAI recorded for ${short(account)}. The wallet that sends it receives the funds; only ${redeemers.length ? `${short(account)} or its ${redeemers.length} approved redeemers` : short(account)} may send it. No ETH is sent, nothing is approved, no other contract is called.`),
    h("dl", { class: "grid grid-cols-[80px_1fr] gap-x-3 gap-y-1" },
      h("dt", { class: "text-muted" }, "Network"), h("dd", { class: "m-0" }, "Ethereum mainnet (chain 1)"),
      h("dt", { class: "text-muted" }, "To"), h("dd", { class: "m-0 font-mono text-[12px] break-all" }, `${c.set.contract} (Blast's BlastExit)`),
      h("dt", { class: "text-muted" }, "Value"), h("dd", { class: "m-0" }, "0"),
      h("dt", { class: "text-muted" }, "Data"), h("dd", { class: "m-0 max-h-28 overflow-auto font-mono text-[12px] break-all" }, data)));
  const note = h("p", { role: "status" });
  txBtn.onclick = () => { tx.hidden = !tx.hidden; txBtn.setAttribute("aria-expanded", String(!tx.hidden)); };
  saveBtn.onclick = () => {
    const capsule = capsuleOf(c, loaded);
    const a = h("a", { href: URL.createObjectURL(new Blob([JSON.stringify(capsule, null, 1)], { type: "application/json" })), download: `afterlight-capsule-${capsule.account}.json` });
    a.click();
  };
  const el = h("article", { class: "claim my-4 rounded-card border border-line bg-panel p-4" },
    h("h3", { class: "font-semibold" }, c.set.label),
    h("p", { class: "text-[20px] font-bold" }, `${eth(c.record.a)} ETH + ${dai(c.record.b)} DAI`),
    status,
    h("p", { class: "text-sm" }, redeemers.length ? `Claimable by this account or ${redeemers.map(short).join(", ")}; the sender receives the funds.` : "Claimable only by this account itself."),
    checks, h("div", { class: "flex flex-wrap gap-2" }, claimBtn, txBtn, saveBtn), tx, note);

  serial(async () => {
    const [accepted, claimed] = await Promise.all([isRootAccepted(c.set.contract, c.root), isClaimed(c.set.contract, account)]);
    checks.append(check("Root accepted by Blast's contract on Ethereum", accepted));
    status.className = claimed ? "text-muted" : "font-semibold text-accent";
    status.textContent = claimed ? "Already claimed: nothing left" : "Unclaimed";
    if (claimed) return;
    const sim = await simulateClaim(c.set.contract, owner, data);
    checks.append(check(sim.ok ? `Ethereum would pay ${eth(c.record.a)} ETH + ${dai(c.record.b)} DAI` : `Simulation reverted: ${sim.error}`, sim.ok, `eth_call from ${short(owner)}, nothing sent`));
    if (accepted && sim.ok) claimBtn.disabled = false;
  }).catch((e) => { status.className = "bad text-bad"; status.textContent = `Ethereum could not be reached: ${(e as Error).message}`; });

  claimBtn.onclick = async () => {
    claimBtn.disabled = true;
    note.className = "text-muted";
    note.textContent = "Waiting for your wallet…";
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
      note.textContent = `Sent, waiting for Ethereum: ${hash}`;
      const r = await waitForReceipt(hash);
      note.className = r.status === "success" ? "ok text-ok" : "bad text-bad";
      note.textContent = r.status === "success" ? `Claimed in block ${r.block}: ${hash}` : `Reverted in block ${r.block}: ${hash}`;
    } catch (e) {
      note.className = "bad text-bad";
      note.textContent = (e as Error).message;
      if (!sent) claimBtn.disabled = false;
    }
  };
  return el;
}

async function lookupOne(addr: Hex, into: HTMLElement) {
  into.append(h("p", { class: "text-muted" }, "Fetching this address's tree (about 0.9 MB) and rebuilding it on your device…"));
  const [claims, redeemable] = await Promise.all([findClaims(loaded, addr), accountsRedeemableBy(loaded, addr)]);
  into.lastChild!.remove();
  if (!claims.length && !redeemable.length) into.append(h("p", {}, `No recovery entry for ${short(addr)} in Blast's archive, and it is not an approved redeemer for any account.`));
  for (const c of claims) into.append(await card(c, addr));
  for (const r of redeemable) {
    into.append(h("h3", { class: "mt-4 font-semibold" }, `${short(addr)} may claim for ${r.accounts.length} account${r.accounts.length > 1 ? "s" : ""}`));
    for (const acc of r.accounts) for (const c of (await findClaims(loaded, acc)).filter((x) => x.set.id === r.set.id)) into.append(await card(c, addr));
  }
}

async function lookup(text: string) {
  const out = $("results");
  const p = parseAddresses(text);
  if ("error" in p) return out.replaceChildren(h("p", { class: "bad text-bad" }, p.error));
  out.replaceChildren();
  for (const [i, a] of p.addresses.entries()) {
    const section = h("section", {}, p.addresses.length > 1 ? h("h2", { class: "mt-6 font-semibold" }, `${i + 1}/${p.addresses.length} · ${short(a)}`) : null);
    out.append(section);
    await lookupOne(a as Hex, section).catch((e) => section.append(h("p", { class: "bad text-bad" }, (e as Error).message)));
  }
}

async function main() {
  applyOwnNodes();
  const input = $("address") as HTMLInputElement;
  const q = new URLSearchParams(location.search).get("address") ?? location.hash.slice(1);
  if (q) input.value = q;
  ($("xrpc") as HTMLInputElement).value = store("afterlight.xrpc") ?? "";
  ($("erpc") as HTMLInputElement).value = store("afterlight.erpc") ?? "";
  ($("mirror") as HTMLInputElement).value = store("afterlight.mirror") ?? "";
  $("nodes").addEventListener("submit", (ev) => {
    ev.preventDefault();
    store("afterlight.xrpc", ($("xrpc") as HTMLInputElement).value.trim());
    store("afterlight.erpc", ($("erpc") as HTMLInputElement).value.trim());
    store("afterlight.mirror", ($("mirror") as HTMLInputElement).value.trim());
    location.reload();
  });
  try {
    loaded = await load();
  } catch (e) {
    $("state").className = "bad text-bad";
    $("state").textContent = `Could not load the recovery package: ${(e as Error).message}`;
    return;
  }
  $("state").textContent = "Recovery package loaded and checked. Enter an address.";
  $("form").addEventListener("submit", (ev) => { ev.preventDefault(); lookup(input.value); });
  if (q) lookup(q);
  const tone = { ok: "ok text-ok", bad: "bad text-bad", warn: "warn text-warn", "": "" } as const;
  for (const t of await trustLines(loaded)) $("trust").append(h("li", { class: tone[t.tone] }, t.text));
}

main();
