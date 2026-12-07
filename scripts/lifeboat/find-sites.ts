// Read-only: finds live DeWEB sites (containers with files) among a range of processors' first circuits.
//   node --import tsx scripts/lifeboat/find-sites.ts [--from N] [--to N] [--circuits N]
import { createPublicClient, http, parseAbi, type Hex } from "viem";
const c = createPublicClient({ transport: http("https://xlayerrpc.okx.com", { batch: { batchSize: 20 } }) });
const F = "0x1f09DAeFA827f02CBb40967cc91b259763760761", OPENER = "0x536adD8F30f03b69f6fbF29d425A816A0dC50106", SR = "0xd6EFb7adCc9c83dC4924Ad56f6a8E4e969b9ADB6";
const abi = parseAbi(["function cpuCount() view returns (uint256)", "function cpuAt(uint256) view returns (address)", "function nextId() view returns (uint256)", "function name() view returns (string)", "function accountOf(address,uint256) view returns (address)", "function isOpened(address,uint256) view returns (bool)", "function pathCount(address) view returns (uint256)"]);
const n = Number(await c.readContract({ address: F, abi, functionName: "cpuCount" }));
const opt = (k: string, d: number) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? Number(process.argv[i + 1]) : d; };
const from = opt("from", 0), to = Math.min(n, opt("to", 40)), perCpu = opt("circuits", 20);
const found: { cpu: string; name: string; id: number; container: string; paths: number }[] = [];
for (let i = from; i < to; i++) {
  const cpu = await c.readContract({ address: F, abi, functionName: "cpuAt", args: [BigInt(i)] });
  const [name, next] = await Promise.all([c.readContract({ address: cpu, abi, functionName: "name" }).catch(() => "?"), c.readContract({ address: cpu, abi, functionName: "nextId" }).catch(() => 0n)]);
  const ids = Array.from({ length: Math.min(Number(next), perCpu) }, (_, k) => k + 1);
  const opened = await Promise.all(ids.map((id) => c.readContract({ address: OPENER, abi, functionName: "isOpened", args: [cpu, BigInt(id)] }).catch(() => false)));
  for (const [k, id] of ids.entries()) {
    if (!opened[k]) continue;
    const container = await c.readContract({ address: OPENER, abi, functionName: "accountOf", args: [cpu, BigInt(id)] });
    const paths = Number(await c.readContract({ address: SR, abi, functionName: "pathCount", args: [container] }));
    if (paths) found.push({ cpu, name, id, container, paths });
  }
}
console.log(`processors scanned: ${from}–${to - 1} of ${n}`);
for (const f of found.sort((a, b) => b.paths - a.paths).slice(0, 15)) console.log(`${f.paths} files · ${f.name} #${f.id} · container ${f.container}`);
