// The Afterlight Walkaway Test: open the recovery app in a fresh browser with the original infrastructure blocked,
// recover a real claim, reject forged ones, and prove from the browser's own request log that blocked hosts were not used.
//
//   node --import tsx scripts/walkaway/run.ts --url <app url> --address <0x…> [--verify-all] [--label name]
//        [--preset mainnet] [--source xlayer|lifeboat]
// --preset mainnet also blocks Polygon and every place Afterlight itself could be hosted (including this machine), and
// requires the page to come from TapeKit's gateway, so the app and its data can only have come from X Layer.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { decodeFunctionData } from "viem";
import { BLAST_EXIT, BLAST_EXIT_ABI } from "@afterlight/blast";

const args = process.argv.slice(2);
const opt = (n: string, d?: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1]! : d; };
const url = opt("url")!;
const address = opt("address")!;
const label = opt("label", "run")!;
const verifyAll = args.includes("--verify-all");
const mainnet = opt("preset") === "mainnet";
const sourceMode = opt("source");
if (!url || !address) throw new Error("usage: run.ts --url URL --address 0x… [--verify-all] [--label name] [--preset mainnet] [--source xlayer|lifeboat]");
if (mainnet && !new URL(url).host.endsWith(".tapekit.org")) throw new Error("--preset mainnet needs the TapeKit gateway URL of the published package");

// Original Blast infrastructure, Polygon's claims interface, and the places Afterlight's own source is hosted.
const BLOCKED = [
  ...(opt("block") ?? "blast.io,www.blast.io,rpc.blast.io,api.blast.io,github.com,raw.githubusercontent.com,objects.githubusercontent.com,vercel.app,zkevm-claims.polygon.technology").split(","),
  ...(mainnet ? ["polygon.technology", "www.polygon.technology", "docs.polygon.technology", "localhost", "127.0.0.1", "afterlight.app", "github.io", "netlify.app", "pages.dev"] : []),
];
const session = `walkaway-${label}-${Date.now()}`;
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const outDir = `docs/results/walkaway/${label}-${stamp}`;
mkdirSync(outDir, { recursive: true });

function ab(...a: string[]): string {
  return execFileSync("agent-browser", ["--session", session, ...a], { encoding: "utf8", timeout: 600_000 }).trim();
}
function evalJs(js: string): string {
  const out = ab("eval", js);
  try { return JSON.parse(out); } catch { return out; }
}
async function waitFor(js: string, seconds: number): Promise<boolean> {
  for (let i = 0; i < seconds; i++) {
    if (String(evalJs(js)) === "true") return true;
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}

const report: Record<string, unknown> = { label, url, address, session, startedAt: new Date().toISOString(), blocked: BLOCKED };
ab("open", "about:blank");
for (const host of BLOCKED) ab("network", "route", `https://${host}/*`, "--abort");
ab("open", "https://example.org/");
// Each block must be proven to work before its absence from the log means anything.
const probe = (h: string) => evalJs(`fetch("https://${h}/", { mode: "no-cors" }).then(() => "reachable", () => "blocked")`);
report.blockProbes = Object.fromEntries(BLOCKED.filter((h) => !/vercel|localhost|127\.0\.0\.1|afterlight\.app|github\.io|netlify|pages\.dev/.test(h)).map((h) => [h, probe(h)]));
// Control: an unblocked host must be reachable, or "blocked" above would prove nothing.
report.controlProbe = { "example.org": probe("example.org") };
ab("network", "requests", "--clear");
ab("network", "har", "start");

const t0 = Date.now();
ab("open", `${url}${url.includes("?") ? "&" : "?"}address=${address}${sourceMode ? `&source=${sourceMode}` : ""}`);
const recovered = await waitFor(`[...document.querySelectorAll(".checks li")].some(li => /Ethereum would pay|Nothing left to claim/.test(li.textContent))`, 120);
report.recovered = recovered;
report.secondsToRecovery = (Date.now() - t0) / 1000;
report.claimText = evalJs(`(() => { const c = document.querySelector(".claim"); return c ? c.innerText : document.querySelector("#results").innerText })()`);
// A fresh profile: the page itself came over the network, not from a cache.
report.pageFromNetwork = evalJs(`(() => { const n = performance.getEntriesByType("navigation")[0]; return n ? n.transferSize > 0 : "unknown" })()`);

// The transaction the page prepared, checked outside the browser: destination, sender rule, and a simulation on an
// Ethereum RPC the page did not use.
const tx = evalJs(`(() => { const t = document.querySelector(".tx"); if (!t) return null; const dd = [...t.querySelectorAll("dd")].map(d => d.textContent.trim()); return { to: dd[1].split(" ")[0], value: dd[2], data: dd[3] } })()`) as unknown as { to: string; value: string; data: `0x${string}` } | null;
if (tx) {
  const known = Object.values(BLAST_EXIT).map((c) => (c as { address: string }).address.toLowerCase());
  const { functionName, args: claimArgs } = decodeFunctionData({ abi: BLAST_EXIT_ABI, data: tx.data });
  const [user, , , redeemers] = claimArgs as unknown as [string, bigint, bigint, string[]];
  // Providers the page does not use. A provider that does not answer is skipped; only a revert counts against the claim.
  let independentSimulation = "no independent provider answered";
  for (const u of ["https://rpc.flashbots.net", "https://rpc.mevblocker.io", "https://eth.merkle.io"]) {
    const sim = await fetch(u, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ from: address, to: tx.to, data: tx.data }, "latest"] }) }).then((r) => r.json()).catch(() => null) as { result?: string; error?: { code?: number; data?: string; message?: string } } | null;
    if (sim && typeof sim.result === "string") { independentSimulation = `ok (${new URL(u).host})`; break; }
    if (sim?.error && (sim.error.data || sim.error.code === 3)) { independentSimulation = `reverted on ${new URL(u).host}: ${JSON.stringify(sim.error).slice(0, 160)}`; break; }
  }
  report.preparedTransaction = {
    to: tx.to, value: tx.value, function: functionName, toIsBlastExit: known.includes(tx.to.toLowerCase()),
    senderRule: [user, ...redeemers].map((a) => a.toLowerCase()).includes(address.toLowerCase()) ? "address is the account or a listed redeemer" : "address is not allowed to send",
    independentSimulation,
  };
}
ab("screenshot", `${outDir}/1-recovered.png`);

evalJs(`(() => { const b = [...document.querySelectorAll("button")].find(x => x.textContent.includes("forged")); if (b) { b.scrollIntoView({ block: "center" }); b.click(); } return !!b })()`);
const forged = await waitFor(`(document.querySelectorAll(".forged li").length >= 5) + ""`, 90);
report.forgedClaims = evalJs(`[...document.querySelectorAll(".forged li")].map(li => li.innerText.replace(/\\s+/g, " "))`);
report.allForgedRejected = forged && (report.forgedClaims as string[]).every((s) => s.includes("rejected"));
ab("screenshot", `${outDir}/2-forged.png`);

if (verifyAll) {
  evalJs(`document.querySelector("#verify-all").click()`);
  await waitFor(`document.querySelector("#verify-log").classList.contains("ok") || document.querySelector("#verify-log").classList.contains("bad")`, 1800);
  report.verifyAll = evalJs(`document.querySelector("#verify-log").innerText + " | " + document.querySelector("#verify-log").className`);
  ab("screenshot", `${outDir}/3-verify-all.png`);
}

report.trust = evalJs(`document.querySelector("#trust").innerText`);
report.pageNetworkPanel = evalJs(`document.querySelector(".walkaway").innerText`);
ab("network", "har", "stop", `${outDir}/network.har`);
const requestLog = ab("network", "requests");
writeFileSync(`${outDir}/requests.txt`, requestLog);
const urls = [...requestLog.matchAll(/\b(?:GET|POST|PUT|HEAD|OPTIONS)\s+(\S+)/g)].map((m) => m[1]!);
try { for (const e of JSON.parse(readFileSync(`${outDir}/network.har`, "utf8")).log?.entries ?? []) urls.push(e.request.url); } catch {}
const hosts: Record<string, number> = {};
for (const u of urls) {
  try { const h = new URL(u).host; hosts[h] = (hosts[h] ?? 0) + 1; } catch {}
}
report.hostsContacted = hosts;
const isBlocked = (h: string) => BLOCKED.some((b) => h === b || h.endsWith(`.${b}`));
report.blockedHostsInLog = Object.keys(hosts).filter(isBlocked);
report.localFilesInLog = urls.filter((u) => u.startsWith("file:"));
report.pass = recovered && (report.localFilesInLog as string[]).length === 0
  && (!report.preparedTransaction || ((report.preparedTransaction as { toIsBlastExit: boolean }).toIsBlastExit && String((report.preparedTransaction as { independentSimulation: string }).independentSimulation).startsWith("ok"))) && report.allForgedRejected === true && (report.blockedHostsInLog as string[]).length === 0
  && Object.values(report.blockProbes as Record<string, string>).every((v) => v === "blocked")
  && (report.controlProbe as Record<string, string>)["example.org"] === "reachable";
report.finishedAt = new Date().toISOString();
report.agentBrowser = execFileSync("agent-browser", ["--version"], { encoding: "utf8" }).trim();
writeFileSync(`${outDir}/report.json`, JSON.stringify(report, null, 1));
ab("close");
console.log(JSON.stringify({ pass: report.pass, recovered, secondsToRecovery: report.secondsToRecovery, allForgedRejected: report.allForgedRejected, hostsContacted: hosts, blockedHostsInLog: report.blockedHostsInLog, out: outDir }, null, 1));
if (!report.pass) process.exit(1);
