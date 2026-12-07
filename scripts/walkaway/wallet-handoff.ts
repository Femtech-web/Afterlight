// What each page hands to a wallet. A mock EIP-1193 provider (what wallet browsers inject) starts on the wrong chain,
// returns the account, and records every request; nothing is signed or broadcast. The recorded transaction is then
// checked independently with checkClaimTx. Ethereum reads (status, simulation) are real.
//   node --import tsx scripts/walkaway/wallet-handoff.ts [--dir build/package]
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const exec = promisify(execFile);
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join } from "node:path";
import { checkClaimTx } from "@afterlight/blast";

const dir = process.argv.includes("--dir") ? process.argv[process.argv.indexOf("--dir") + 1]! : "build/package";
const ADDRESS = "0x007fee34d1095c8b6be44a9030bf6305ea366848";
const server = createServer((req, res) => {
  const p = join(dir, decodeURIComponent(new URL(req.url!, "http://x").pathname).replace(/^\/+/, "") || "index.html");
  if (!existsSync(p)) return res.writeHead(404).end();
  res.writeHead(200, { "content-type": extname(p) === ".html" ? "text/html; charset=utf-8" : "application/octet-stream" }).end(readFileSync(p));
});
await new Promise<void>((r) => server.listen(8797, "127.0.0.1", r));

const MOCK = `(() => {
  const log = [];
  let chain = "0xa";
  window.__walletLog = log;
  window.ethereum = { request: async ({ method, params }) => {
    log.push({ method, params });
    if (method === "eth_requestAccounts" || method === "eth_accounts") return ["${ADDRESS}"];
    if (method === "eth_chainId") return chain;
    if (method === "wallet_switchEthereumChain") { chain = params[0].chainId; return null; }
    if (method === "eth_sendTransaction") return "0x" + "ab".repeat(32);
    throw new Error("unsupported in this test: " + method);
  } };
  return "mock wallet installed";
})()`;

const results: Record<string, unknown> = { at: new Date().toISOString(), evidence: "observed (mock wallet; nothing signed or sent; Ethereum reads real)" };
for (const page of ["index.html", "recover.html"]) {
  const s = `wallet-${page.replace(".", "-")}-${Date.now()}`;
  const ab = async (...a: string[]) => (await exec("agent-browser", ["--session", s, ...a], { encoding: "utf8", timeout: 600_000 })).stdout.trim();
  const evalJs = async (js: string) => { const o = await ab("eval", js); try { return JSON.parse(o); } catch { return o; } };
  const waitFor = async (re: RegExp, seconds: number) => {
    for (let i = 0; i < seconds; i++) {
      let t = "";
      try { t = String(await evalJs("document.body ? document.body.innerText : ''")); } catch {}
      if (re.test(t)) return true;
      await new Promise((r) => setTimeout(r, 1000));
    }
    return false;
  };
  try {
    await ab("open", "about:blank");
    await ab("eval", `location.href = "http://127.0.0.1:8797/${page}?address=${ADDRESS}"; "navigating"`);
    const ready = await waitFor(/Ethereum would pay/, 120);
    await evalJs(MOCK);
    await evalJs(`(() => { const b = [...document.querySelectorAll("button")].find((x) => x.textContent.includes("Claim with my wallet") && !x.disabled); b.scrollIntoView({ block: "center" }); b.click(); return true })()`);
    const sent = await waitFor(/Sent(,| from)/, 60);
    const log = await evalJs("JSON.stringify(window.__walletLog)");
    const calls = JSON.parse(String(log)) as { method: string; params?: any[] }[];
    const tx = calls.find((c) => c.method === "eth_sendTransaction")?.params?.[0];
    const check = tx ? checkClaimTx({ chainId: tx.chainId, to: tx.to, value: tx.value, data: tx.data }, tx.from) : null;
    results[page] = {
      claimable: ready, handedToWallet: sent, walletRequests: calls.map((c) => c.method),
      switchedToMainnet: calls.some((c) => c.method === "wallet_switchEthereumChain" && c.params?.[0]?.chainId === "0x1"),
      transaction: tx ? { from: tx.from, to: tx.to, value: tx.value, chainId: tx.chainId, dataBytes: (tx.data.length - 2) / 2 } : null,
      independentCheck: check ? { ok: check.ok, problems: check.problems, account: check.claim?.account, ethWei: check.claim?.ethWei } : null,
    };
  } finally {
    try { await ab("close"); } catch {}
  }
}
server.close();
writeFileSync("docs/results/wallet-handoff.json", JSON.stringify(results, null, 1));
console.log(JSON.stringify(results, null, 1));
