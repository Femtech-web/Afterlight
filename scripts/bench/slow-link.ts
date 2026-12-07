// The pages over a slow mobile link: the package served next to the page at ~50 KB/s with 400 ms per request
// (similar to a weak 3G connection), each page opened in a fresh browser profile. Measures when the page is usable
// (package loaded and checked) and when a lookup has Ethereum's answer; then a second visit in the same profile (files
// already verified come from the page's cache), and a fresh visit where every data download is cut partway (the page
// must fall back to another source; here, X Layer mainnet). Ethereum reads are real; nothing is sent.
//   node --import tsx scripts/bench/slow-link.ts [--kbps 400] [--dir build/package]
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const exec = promisify(execFile);
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join } from "node:path";

const opt = (n: string, d: string) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1]! : d; };
const dir = opt("dir", "build/package"), bytesPerSec = (Number(opt("kbps", "400")) * 1000) / 8;
const types: Record<string, string> = { ".html": "text/html; charset=utf-8", ".json": "application/json" };
let served = 0, cut = false;
const server = createServer(async (req, res) => {
  const p = join(dir, decodeURIComponent(new URL(req.url!, "http://x").pathname).replace(/^\/+/, "") || "index.html");
  if (!existsSync(p)) return res.writeHead(404).end();
  const b = readFileSync(p);
  await new Promise((r) => setTimeout(r, 400));
  res.writeHead(200, { "content-type": types[extname(p)] ?? "application/octet-stream", "content-length": b.length });
  for (let o = 0; o < b.length; o += 5_000) {
    if (cut && p.includes("/data/") && o > b.length * 0.3) { served += o; return res.destroy(); }
    res.write(b.subarray(o, o + 5_000));
    await new Promise((r) => setTimeout(r, (5_000 / bytesPerSec) * 1000));
  }
  served += b.length;
  res.end();
});
await new Promise<void>((r) => server.listen(8796, "127.0.0.1", r));
const ADDRESS = "0x007fee34d1095c8b6be44a9030bf6305ea366848";
const results: Record<string, unknown> = { at: new Date().toISOString(), link: { kbps: Number(opt("kbps", "400")), perRequestMs: 400 }, evidence: "observed (local throttled server, real Ethereum reads)" };
async function visit(s: string, page: string) {
  const ab = async (...a: string[]) => (await exec("agent-browser", ["--session", s, ...a], { encoding: "utf8", timeout: 600_000 })).stdout.trim();
  const evalJs = async (js: string) => { const o = await ab("eval", js); try { return JSON.parse(o); } catch { return o; } };
  served = 0;
  const t0 = Date.now();
  await ab("open", "about:blank");
  await ab("eval", `location.href = "http://127.0.0.1:8796/${page}?address=${ADDRESS}"; "navigating"`);
  let usable = 0, answered = 0;
  for (let i = 0; i < 600 && !answered; i++) {
    let text = "";
    try { text = String(await evalJs(`document.body ? document.body.innerText : ""`)); } catch {}
    if (!usable && /Recovery package loaded|Rebuilt and checked|Fetching this address|Proof rebuilt/.test(text)) usable = (Date.now() - t0) / 1000;
    if (/Ethereum would pay|Nothing left to claim/.test(text)) answered = (Date.now() - t0) / 1000;
    else await new Promise((r) => setTimeout(r, 500));
  }
  return { secondsUntilUsable: usable || null, secondsUntilEthereumAnswer: answered || null, bytesServed: served };
}
const close = async (s: string) => { try { await exec("agent-browser", ["--session", s, "close"]); } catch {} };
for (const page of ["index.html", "recover.html"]) {
  const s = `slowlink-${page.replace(".", "-")}-${Date.now()}`;
  const first = await visit(s, page);
  const again = await visit(s, page);
  await close(s);
  cut = true;
  const c = `slowlink-cut-${page.replace(".", "-")}-${Date.now()}`;
  const interrupted = await visit(c, page);
  await close(c);
  cut = false;
  results[page] = { pageBytes: readFileSync(join(dir, page)).length, firstVisit: first, secondVisitSameProfile: again, downloadsCutPartway: interrupted };
}
server.close();
writeFileSync("docs/results/slow-link.json", JSON.stringify(results, null, 1));
console.log(JSON.stringify(results, null, 1));
