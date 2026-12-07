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

## What "page host" meant in the rehearsals

A mainnet fork has no TapeKit gateway, so in the rehearsals the page (`index.html`) was served by a static file
server on this machine (`127.0.0.1:8788`); the app then read its data **directly from the fork's X Layer state**
(the "read directly from X Layer" mode) or from files next to it. That proves the app works without blast.io, but
not that the page itself came from TapeOut. The mainnet run closes that gap: the page comes from TapeKit's gateway,
which serves bytes it reads from X Layer and checks against their on-chain SHA-256, and this machine's servers are
blocked.

## Minimum a new user needs

| To | Needs |
|---|---|
| Check an address | the app's TapeKit link (or `.tape` name), and the address |
| Claim | the above, plus a wallet holding the account or one of its approved redeemers, and a little ETH for gas |
| Recover if TapeKit or the name is gone | the seal address, or the processor address (circuit 1), and any X Layer RPC: `afterlight fetch --seal …` |
| Recover if X Layer is unreachable | a recovery capsule saved earlier, and any Ethereum RPC: `afterlight capsule FILE` |

## Automated (browser)

```
node --import tsx scripts/walkaway/run.ts --url <app url> --address <0x…> [--verify-all] --label <name>
    [--preset mainnet] [--source xlayer|lifeboat]
```

`--preset mainnet` requires the TapeKit gateway URL and also blocks Polygon's sites and every place Afterlight could
be self-hosted (this machine, GitHub, Vercel, GitHub Pages, Netlify, Cloudflare Pages). `--source` forces the page to
read its data straight from X Layer's site store, or through the seal's Lifeboat.

1. Opens a fresh browser session (no cache, no storage).
2. Blocks blast.io, its subdomains, GitHub and Polygon's claims site, then **proves each block** with a probe fetch,
   and proves the probe works with a control host that must stay reachable.
3. Loads the app with the address, waits for the outcome (Ethereum's simulation of the claim, or "nothing left").
4. Runs the five forged claims; all must be rejected by Blast's contract.
5. Reads the unsigned transaction the page prepared and checks it outside the browser: it must call `claim` on one
   of Blast's two BlastExit contracts, the address must be allowed to send it, and it must simulate successfully on
   an Ethereum RPC the page did not use.
6. Optionally downloads and verifies all 65 trees.
7. Records every request the browser made and fails if any blocked host or local file appears.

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
| own processor, sealed, fork: app in Lifeboat mode | clean browser; blast.io, GitHub, Polygon blocked (proven) | **pass**: Safe recovered in 13.9 s through the seal's Lifeboat (site store not used); 5/5 forged rejected; prepared transaction decoded and simulated on an independent RPC |
| own processor, sealed, fork: **SiteRegistry's code deleted** | same; the app asked for its normal X Layer path | **pass**: the app noticed and fell back to the Lifeboat by itself; recovered in 14.0 s; 5/5 forged rejected |
| Lifeboat failure demo (CLI), fork | store upgraded, store deleted, files rewritten by the container, a lying RPC (6 tamperings plus an honest control), a decoy seal | **pass**, each refusal for its own reason ([result](results/lifeboat/fork-demo-2026-12-06T14-31-12-234Z.json)) |
| **cold start from the recovery card**, fork, sealed | empty folder, only the card; SiteRegistry's code deleted; GitHub, TapeKit, blast.io, Polygon refused | **pass**: reader fetched from its own data contract and matched the card; 87 files (60.4 MB) rebuilt and matched the card's manifest; 65/65 roots on Ethereum; real claim prepared; 5 fraud cases refused for their own reasons ([result](results/lifeboat/fresh-bootstrap-2026-12-06T17-07-26-770Z.json)) |
| cold start, browser | the app served by the user's own reader from that folder | **pass**: recovered in 5.6 s; 5/5 forged rejected; "Sealed: pins this exact manifest"; prepared transaction simulated on an independent RPC |
| another TapeOut app (COIN-OP), fork | empty folder, only its site card (head + index hash) | **pass**: 143 files rebuilt from chunk contracts and rendered ([result](results/lifeboat/coinop-pin-fork.json)) |
| mainnet | after publication | — |
