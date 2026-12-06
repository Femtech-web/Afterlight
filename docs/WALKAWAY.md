# The Afterlight Walkaway Test

A recovery tool is only as good as what still works when its makers are gone. This test removes the original
infrastructure and our own, then recovers a real claim.

## Real shutdowns versus simulated ones

| Service | State | How we know |
|---|---|---|
| Blast L2 (`rpc.blast.io`, PublicNode, dRPC free tier) | **really gone** | no answer / "unsupported platform" / "chain is not available" (2026-12-05) |
| blast.io (recovery site and claim files) | still online; **blocked** in the test | Blast's final support date is 2027-11-04 |
| Afterlight's source hosting (GitHub) | online; **blocked** in the test | — |
| Polygon zkEVM claims site and API | online; **blocked** in the zkEVM test | Polygon retires them after 2027-12-31 |

## Automated (browser)

```
node --import tsx scripts/walkaway/run.ts --url <app url> --address <0x…> [--verify-all] --label <name>
```

1. Opens a fresh browser session (no cache, no storage).
2. Blocks blast.io, its subdomains, GitHub and Polygon's claims site, then **proves each block** with a probe fetch,
   and proves the probe works with a control host that must stay reachable.
3. Loads the app with the address, waits for the outcome (Ethereum's simulation of the claim, or "nothing left").
4. Runs the five forged claims; all must be rejected by Blast's contract.
5. Optionally downloads and verifies all 65 trees.
6. Records every request the browser made and fails if any blocked host appears.

Output: `docs/results/walkaway/<label>-<time>/report.json`, screenshots, the request log.

## By hand (for judges)

1. Block blast.io: add `0.0.0.0 blast.io`, `0.0.0.0 www.blast.io` and `0.0.0.0 rpc.blast.io` to your hosts file, or use your browser's request blocking.
2. Open a private window and the developer tools' Network tab.
3. Open the app's TapeOut gateway URL (README) and paste an address from the archive.
4. Watch the result, try a forged claim, and check the Network tab: only the gateway, X Layer nodes and an Ethereum node.
5. Optional, no browser: `node afterlight.mjs lookup <address> --container <container> --show-hosts`.

## Results

| Run | Where | Result |
|---|---|---|
| fork rehearsal | app read directly from a sealed container on an X Layer mainnet fork; Ethereum mainnet | **pass**: recovery 2.2 s; 5/5 forged rejected; hosts: page, X Layer node, one Ethereum RPC; all blocks proven |
| full package, local server | clean browser; blast.io, GitHub, Polygon blocked (proven); control host reachable | **pass**: Safe account recovered in 2.1 s; 5/5 forged rejected; all 65 trees verified in the browser (57.4 MB, 54 s); hosts: page server, one Ethereum RPC |
| Polygon zkEVM, CLI | preserved exit; Polygon site/API, zkEVM RPCs, Sequence refused | **pass**: claim rebuilt from Ethereum alone and simulated successfully; hosts contacted: Ethereum RPC only ([evidence](results/zkevm/)) |
| mainnet | after publication | — |
