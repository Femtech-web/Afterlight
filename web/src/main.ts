import type { Hex } from "viem";
import { bytesToHex, hexToBytes, keccak256, type ClaimSet } from "@afterlight/core";
import { accountsRedeemableBy, findClaims, getFile, loadManifest, type Claim, type Loaded, type Source } from "./data.ts";
import { claimCalldata, connectWallet, contractHoldings, isClaimed, isRootAccepted, sendWithWallet, simulateClaim, waitForReceipt } from "./eth.ts";
import { ethCall } from "./xlayer.ts";
import { openLifeboat } from "@afterlight/engine/lifeboat";
import { createRpcPool } from "@afterlight/engine/rpc";
import { HEADER_BYTES, decodeBody, decodeHeader, buildStandardTree } from "@afterlight/core";
import { blastLeafOf } from "@afterlight/blast";

declare const __HOME__: { chainId: number; name: string; container: Hex; processor: Hex; circuitId: string; registry: Hex; rpcs: string[] } | null;
const HOME = typeof __HOME__ === "undefined" ? null : __HOME__;
declare const __SEAL_CODE__: { hash: string; refs: [number, number][] };

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;

function h(tag: string, attrs: Record<string, string> = {}, ...kids: (Node | string | null | undefined)[]): HTMLElement {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  for (const k of kids) if (k != null) el.append(k);
  return el;
}

function fmt(wei: bigint, decimals: number, places: number): string {
  if (wei === 0n) return "0";
  const base = 10n ** BigInt(decimals);
  const whole = wei / base;
  const frac = (wei % base).toString().padStart(decimals, "0").slice(0, places).replace(/0+$/, "");
  if (whole === 0n && !frac) return `<0.${"0".repeat(places - 1)}1`;
  return `${whole.toLocaleString("en-US")}${frac ? `.${frac}` : ""}`;
}

const eth = (w: bigint) => fmt(w, 18, 6);
const dai = (w: bigint) => fmt(w, 18, w < 10n ** 18n ? 4 : 2);
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

let loaded: Loaded;

// Package files next to the page (a TapeKit shell or a local copy) first; then X Layer's site store; then the Lifeboat,
// which needs only the circuit's seal and eth_getCode, so it still works if the site store, container logic, names or
// gateways change or disappear.
async function load(): Promise<Loaded> {
  const want = new URLSearchParams(location.search).get("source");
  if (!want) {
    try {
      return await loadManifest({ kind: "origin" });
    } catch {}
  }
  if (!HOME) throw new Error("This copy has no package files next to it and no X Layer address to read them from.");
  let why = "requested";
  if (want !== "lifeboat") {
    try {
      return await loadManifest({ kind: "xlayer", rpcs: HOME.rpcs, container: HOME.container, registry: HOME.registry });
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

function sourceLabel(s: Source): string {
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
    const r = await fetch(HOME.rpcs[0]!, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getCode", params: [seal, "latest"] }) });
    const code = hexToBytes(((await r.json()) as { result: string }).result);
    for (const [start, len] of __SEAL_CODE__.refs) code.fill(0, start, start + len);
    if (bytesToHex(keccak256(code)) !== __SEAL_CODE__.hash) return null;
    const [container, processor, circuit, manifest, lifeboat, lifeboatSha256] = await Promise.all(
      ["0x90e534a7", "0xce1b1d43", "0x030c9d5c", "0xd408b96c", "0xc3cd0005", "0x8770abb5"].map((s) => ethCall(HOME.rpcs, seal, s as Hex)));
    const same = `0x${container!.slice(26)}`.toLowerCase() === HOME.container.toLowerCase() && `0x${processor!.slice(26)}`.toLowerCase() === HOME.processor.toLowerCase() && BigInt(circuit!) === BigInt(HOME.circuitId);
    return same ? { seal, manifest: manifest!, lifeboat: `0x${lifeboat!.slice(26)}`, lifeboatSha256: lifeboatSha256! } : null;
  })());
}

async function sealStatus(): Promise<{ sealed: boolean; holder?: string; pinned?: string }> {
  if (!HOME) return { sealed: false };
  const p = await sealPins();
  return p ? { sealed: true, holder: p.seal, pinned: p.manifest } : { sealed: false, holder: await holderOf() };
}

async function showTrust() {
  const box = $("#trust");
  box.replaceChildren(h("li", {}, `Package manifest SHA-256 ${short(loaded.manifestSha256)} · files ${sourceLabel(loaded.source)}`));
  try {
    const s = await sealStatus();
    if (s.sealed && s.pinned?.toLowerCase() === loaded.manifestSha256) box.append(h("li", { class: "ok" }, `Sealed: seal ${short(s.holder!)} pins this exact manifest and a Lifeboat index, so the publisher can no longer change these files. If TapeOut's site store or container logic were ever changed, the original bytes would still be recoverable from their immutable chunk contracts (open with ?source=lifeboat, or \`afterlight verify --seal\`).`));
    else if (s.sealed) box.append(h("li", { class: "bad" }, `The seal pins a different manifest (${short(s.pinned!)}). Do not trust these files.`));
    else if (!HOME) box.append(h("li", { class: "warn" }, "This copy is not published on X Layer yet. Every proof is still checked against Ethereum."));
    else box.append(h("li", { class: "warn" }, `Not sealed yet: the publisher ${short(s.holder ?? "")} can still change files. Every proof is still checked against Ethereum.`));
  } catch {
    box.append(h("li", { class: "warn" }, "Seal status could not be read from X Layer right now."));
  }
}

async function showTotals() {
  const sets = loaded.manifest.claimSets;
  let e = 0n, d = 0n, block = 0;
  const holdings = await Promise.all(sets.map((s) => contractHoldings(s.contract, s.assets.find((a) => a.token)!.token!)));
  for (const x of holdings) { e += x.eth; d += x.dai; block = Math.max(block, x.block); }
  $("#still-eth").textContent = eth(e).split(".")[0]!;
  $("#still-dai").textContent = dai(d).split(".")[0]!;
  $("#still-block").textContent = `live from Ethereum, block ${block.toLocaleString("en-US")}`;
  $("#leaves").textContent = sets.reduce((n, s) => n + s.segments.reduce((m, g) => m + g.leaves, 0), 0).toLocaleString("en-US");
}

function check(label: string, state: "wait" | "ok" | "bad", detail = ""): HTMLElement {
  return h("li", { class: state }, h("span", { class: "mark" }, state === "ok" ? "✓" : state === "bad" ? "✕" : "…"), h("span", {}, label), detail ? h("small", {}, detail) : null);
}

function txPanel(c: Claim, data: Hex): HTMLElement {
  const body = h("div", { class: "tx", hidden: "" },
    h("p", {}, "Send this from the account itself, or from one of its approved redeemers. ETH and DAI go to the wallet that sends it. No approval, no fee, no other contract."),
    h("dl", {},
      h("dt", {}, "Network"), h("dd", {}, "Ethereum mainnet (chain 1)"),
      h("dt", {}, "To"), h("dd", { class: "mono" }, `${c.set.contract} (Blast's BlastExit)`),
      h("dt", {}, "Value"), h("dd", {}, "0"),
      h("dt", {}, "Data"), h("dd", { class: "mono data" }, data)),
    h("button", { class: "ghost", "data-copy": data }, "Copy data"));
  return body;
}

async function renderClaim(c: Claim, owner: Hex): Promise<HTMLElement> {
  const ethA = c.set.assets.find((a) => a.field === "a")!;
  const card = h("article", { class: "claim" });
  const checks = h("ul", { class: "checks" });
  const status = h("div", { class: "status" }, "Checking Ethereum…");
  const data = claimCalldata(c);
  const redeemers = c.record.list.map(bytesToHex);
  card.append(
    h("header", {}, h("h3", {}, c.set.label), h("span", { class: "muted" }, `tree ${c.tree} · ${c.leaves.toLocaleString("en-US")} accounts`)),
    h("div", { class: "amounts" },
      h("div", {}, h("small", {}, "Entitlement"), h("strong", {}, `${eth(c.record.a)} ${ethA.symbol}`), h("strong", {}, `${dai(c.record.b)} DAI`)),
      status),
    h("p", { class: "who" }, redeemers.length
      ? `Can be claimed by this account or by ${redeemers.map(short).join(", ")} (approved in Blast's data; Blast may also have approved others on chain before giving up control). ETH and DAI go to whichever of them sends the claim.`
      : "Can be claimed only by this account itself; ETH and DAI go to it."),
    checks);
  const actions = h("div", { class: "actions" });
  const tx = txPanel(c, data);
  const show = h("button", { class: "ghost" }, "Show unsigned transaction");
  show.onclick = () => { tx.hidden = !tx.hidden; };
  const claimBtn = h("button", { class: "primary", disabled: "" }, "Claim with my wallet");
  const forge = h("button", { class: "ghost" }, "Try a forged claim");
  actions.append(claimBtn, show, forge);
  card.append(actions, tx);

  checks.append(check("Data matches the package manifest (SHA-256)", "ok"));
  checks.append(check("Proof rebuilt on this device from the archive", c.verifiedLocally ? "ok" : "bad", short(c.root)));
  const rootLi = check("Root accepted by Blast's contract on Ethereum", "wait");
  const simLi = check("Ethereum simulation of this claim", "wait");
  checks.append(rootLi, simLi);

  const account = bytesToHex(c.record.account) as Hex;
  const [accepted, claimed] = await Promise.all([isRootAccepted(c.set.contract, c.root), isClaimed(c.set.contract, account)]);
  rootLi.replaceWith(check("Root accepted by Blast's contract on Ethereum", accepted ? "ok" : "bad", `roots(${short(c.root)}) = ${accepted}`));
  if (claimed) {
    status.replaceChildren(h("small", {}, "Status"), h("strong", { class: "done" }, "Already claimed"), h("span", {}, `Remaining: 0 · claimed ${eth(c.record.a)} ETH + ${dai(c.record.b)} DAI`));
    simLi.replaceWith(check("Nothing left to claim for this account", "ok"));
    return card;
  }
  status.replaceChildren(h("small", {}, "Status"), h("strong", { class: "open" }, "Unclaimed"), h("span", {}, `Remaining: ${eth(c.record.a)} ETH + ${dai(c.record.b)} DAI`));
  const sim = await simulateClaim(c.set.contract, owner, data);
  const why = sim.ok ? "" : sim.error === "ETHTransferFailed"
    ? " — this wallet cannot accept ETH, so it cannot claim; send the claim from the account or another listed redeemer"
    : sim.error === "InvalidRedeemer" ? " — this wallet is not allowed to claim for this account" : "";
  simLi.replaceWith(check(sim.ok ? `Ethereum would pay ${eth(c.record.a)} ETH + ${dai(c.record.b)} DAI` : `Simulation reverted: ${sim.error}${why}`, sim.ok ? "ok" : "bad", `eth_call from ${short(owner)}, nothing sent`));
  const allowed = [account, ...redeemers.map((r) => r.toLowerCase())];
  if (accepted && sim.ok) claimBtn.removeAttribute("disabled");
  claimBtn.onclick = async () => {
    const note = h("p", { class: "muted" }, "Waiting for your wallet…");
    card.append(note);
    try {
      const from = await connectWallet();
      if (!allowed.includes(from)) throw new Error(`Your wallet ${short(from)} is not this account or one of its listed redeemers; nothing was sent.`);
      const check2 = await simulateClaim(c.set.contract, from, data);
      if (!check2.ok) throw new Error(`Ethereum would reject this claim from ${short(from)} (${check2.error}); nothing was sent.`);
      const hash = await sendWithWallet(from, c.set.contract, data);
      note.replaceChildren(`Sent from ${short(from)}, waiting for Ethereum: `, h("span", { class: "mono" }, hash));
      const r = await waitForReceipt(hash);
      note.className = r.status === "success" ? "ok" : "bad";
      note.replaceChildren(r.status === "success" ? `Claimed in block ${r.block.toLocaleString("en-US")}: ` : `Reverted in block ${r.block}: `, h("span", { class: "mono" }, hash));
    } catch (e) {
      note.className = "bad";
      note.textContent = String((e as Error).message);
    }
  };
  forge.onclick = async () => {
    forge.setAttribute("disabled", "");
    const list = h("ul", { class: "checks forged" });
    card.append(h("h4", {}, "Forged claims, simulated on Ethereum (all must fail)"), list);
    const flipped = [...c.proof];
    flipped[0] = `0x${(parseInt(flipped[0]!.slice(2, 4), 16) ^ 1).toString(16).padStart(2, "0")}${flipped[0]!.slice(4)}` as Hex;
    const other = loaded.manifest.claimSets.flatMap((s) => s.segments).find((s) => s.root !== c.root)!.root;
    const cases: [string, Hex, Hex][] = [
      ["Amount raised by 1 wei", claimCalldata({ ...c, record: { ...c.record, a: c.record.a + 1n } }), owner],
      ["One bit of the proof flipped", claimCalldata({ ...c, proof: flipped }), owner],
      ["Proof aimed at another tree's root", claimCalldata({ ...c, root: other }), owner],
      ["A root Blast never accepted", claimCalldata({ ...c, root: `0x${"ab".repeat(32)}` as Hex }), owner],
      ["Sent by a wallet that is not approved", data, "0x000000000000000000000000000000000000dEaD"],
    ];
    for (const [label, d, from] of cases) {
      const r = await simulateClaim(c.set.contract, from, d);
      list.append(check(label, r.ok ? "bad" : "ok", r.ok ? "accepted — this should never happen" : `rejected: ${r.error}`));
    }
  };
  return card;
}

async function lookup(input: string) {
  const out = $("#results");
  const addr = input.trim().toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(addr)) {
    out.replaceChildren(h("p", { class: "bad" }, "Enter a full 0x address (42 characters)."));
    return;
  }
  out.replaceChildren(h("p", { class: "muted" }, "Fetching this address's tree from the archive and rebuilding it on your device…"));
  const t0 = performance.now();
  const [claims, redeemable] = await Promise.all([findClaims(loaded, addr as Hex), accountsRedeemableBy(loaded, addr as Hex)]);
  const took = ((performance.now() - t0) / 1000).toFixed(1);
  out.replaceChildren();
  if (!claims.length && !redeemable.length) {
    out.append(h("p", {}, `No recovery entry for ${short(addr)} in Blast's archive, and it is not an approved redeemer for any account. (${took} s)`));
    return;
  }
  for (const c of claims) out.append(await renderClaim(c, addr as Hex));
  for (const r of redeemable) {
    out.append(h("h3", {}, `${short(addr)} is approved to claim for ${r.accounts.length} account${r.accounts.length > 1 ? "s" : ""} (${r.set.label})`));
    for (const acc of r.accounts) {
      const cs = (await findClaims(loaded, acc)).filter((c) => c.set.id === r.set.id);
      for (const c of cs) out.append(await renderClaim(c, addr as Hex));
    }
  }
  out.append(h("p", { class: "muted" }, `Rebuilt and checked in ${took} s.`));
  showNetwork();
}

async function verifyAll(btn: HTMLButtonElement) {
  btn.setAttribute("disabled", "");
  const log = $("#verify-log");
  const segs = loaded.manifest.claimSets.flatMap((s) => s.segments.map((g) => ({ s, g })));
  let ok = 0, bytes = 0;
  const t0 = performance.now();
  for (const [i, { s, g }] of segs.entries()) {
    const file = await getFile(loaded, g.path, g.sha256);
    bytes += file.length;
    const head = decodeHeader(file);
    const body = await new Response(new Blob([file.slice(HEADER_BYTES)]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
    const root = bytesToHex(buildStandardTree(decodeBody(new Uint8Array(body), head.leafCount, head.rawLength).map(blastLeafOf)).root);
    const accepted = root === g.root && (await isRootAccepted(s.contract, root as Hex));
    ok += accepted ? 1 : 0;
    log.textContent = `${i + 1}/${segs.length} trees · ${ok} roots rebuilt and accepted by Ethereum · ${(bytes / 1e6).toFixed(1)} MB · ${((performance.now() - t0) / 1000).toFixed(0)} s`;
  }
  log.classList.add(ok === segs.length ? "ok" : "bad");
  showNetwork();
}

function showNetwork() {
  const hosts = new Map<string, number>();
  for (const e of performance.getEntriesByType("resource")) {
    try {
      const u = new URL(e.name);
      hosts.set(u.host || "this page", (hosts.get(u.host) ?? 0) + 1);
    } catch {}
  }
  const list = $("#network");
  list.replaceChildren(...[...hosts].sort((a, b) => b[1] - a[1]).map(([host, n]) => h("li", {}, h("span", { class: "mono" }, host), ` ${n} request${n > 1 ? "s" : ""}`)));
  const blast = [...hosts.keys()].some((x) => /(^|\.)blast\.io$/.test(x));
  $("#blast-contacted").textContent = blast ? "blast.io WAS contacted" : "blast.io: never contacted";
  $("#blast-contacted").className = blast ? "bad" : "ok";
}

async function main() {
  try {
    loaded = await load();
  } catch (e) {
    $("#results").replaceChildren(h("p", { class: "bad" }, `Could not load the recovery package: ${(e as Error).message}`));
    return;
  }
  $("#form").addEventListener("submit", (ev) => {
    ev.preventDefault();
    lookup(($("#address") as HTMLInputElement).value).catch((e) => $("#results").replaceChildren(h("p", { class: "bad" }, String((e as Error).message))));
  });
  $("#verify-all").addEventListener("click", (ev) => verifyAll(ev.currentTarget as HTMLButtonElement).catch((e) => ($("#verify-log").textContent = String(e))));
  document.addEventListener("click", (ev) => {
    const t = ev.target as HTMLElement;
    const v = t.getAttribute("data-copy");
    if (v) navigator.clipboard?.writeText(v).then(() => (t.textContent = "Copied"));
  });
  const q = new URLSearchParams(location.search).get("address") ?? location.hash.slice(1);
  if (q) {
    ($("#address") as HTMLInputElement).value = q;
    lookup(q).catch(() => {});
  }
  await Promise.allSettled([showTotals(), showTrust()]);
  showNetwork();
}

export type { ClaimSet };
main();
