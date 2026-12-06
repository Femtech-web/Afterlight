// The Afterlight Walkaway Test: open the recovery app in a fresh browser with the original infrastructure blocked,
// recover a real claim, reject forged ones, and prove from the browser's own request log that blocked hosts were not used.
//
//   node --import tsx scripts/walkaway/run.ts --url <app url> --address <0x…> [--verify-all] [--label name]
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const opt = (n: string, d?: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1]! : d; };
const url = opt("url")!;
const address = opt("address")!;
const label = opt("label", "run")!;
const verifyAll = args.includes("--verify-all");
if (!url || !address) throw new Error("usage: run.ts --url URL --address 0x… [--verify-all] [--label name]");

// Original Blast infrastructure, Polygon's claims interface, and the places Afterlight's own source is hosted.
const BLOCKED = (opt("block") ?? "blast.io,www.blast.io,rpc.blast.io,api.blast.io,github.com,raw.githubusercontent.com,objects.githubusercontent.com,vercel.app,zkevm-claims.polygon.technology").split(",");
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
report.blockProbes = Object.fromEntries(BLOCKED.filter((h) => !h.includes("vercel")).map((h) => [h, probe(h)]));
// Control: an unblocked host must be reachable, or "blocked" above would prove nothing.
report.controlProbe = { "example.org": probe("example.org") };
ab("network", "requests", "--clear");
ab("network", "har", "start");

const t0 = Date.now();
ab("open", `${url}${url.includes("?") ? "&" : "?"}address=${address}`);
const recovered = await waitFor(`[...document.querySelectorAll(".checks li")].some(li => /Ethereum would pay|Nothing left to claim/.test(li.textContent))`, 120);
report.recovered = recovered;
report.secondsToRecovery = (Date.now() - t0) / 1000;
report.claimText = evalJs(`(() => { const c = document.querySelector(".claim"); return c ? c.innerText : document.querySelector("#results").innerText })()`);
ab("screenshot", `${outDir}/1-recovered.png`);

ab("scrollintoview", "button.ghost:last-of-type");
evalJs(`(() => { const b = [...document.querySelectorAll("button")].find(x => x.textContent.includes("forged")); b && b.click(); return !!b })()`);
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
report.pass = recovered && report.allForgedRejected === true && (report.blockedHostsInLog as string[]).length === 0
  && Object.values(report.blockProbes as Record<string, string>).every((v) => v === "blocked")
  && (report.controlProbe as Record<string, string>)["example.org"] === "reachable";
report.finishedAt = new Date().toISOString();
report.agentBrowser = execFileSync("agent-browser", ["--version"], { encoding: "utf8" }).trim();
writeFileSync(`${outDir}/report.json`, JSON.stringify(report, null, 1));
ab("close");
console.log(JSON.stringify({ pass: report.pass, recovered, secondsToRecovery: report.secondsToRecovery, allForgedRejected: report.allForgedRejected, hostsContacted: hosts, blockedHostsInLog: report.blockedHostsInLog, out: outDir }, null, 1));
if (!report.pass) process.exit(1);
