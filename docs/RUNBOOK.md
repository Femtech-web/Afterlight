# Mainnet deployment and verification runbook

Every step is idempotent and resumable; state is kept in `deployments/xlayer.json`. Steps that spend need the
publisher funded; **publication and sealing are separate approval decisions.**

## 0. Funding (publisher `0x9702796836EE10DB9906eEcee673D90C1E76A877`, control proven in `docs/results/publisher-control.json`)

| Need on X Layer | Amount | Route |
|---|---|---|
| OKB | about 0.3525 (+10% margin) | sent directly, plus `fund-publisher.ts relay eth:usdt xlayer <amount>` (Relay) |
| BEM | 0.11 (createCPU 0.10 + one NAND 0.01) | `fund-publisher.ts relay eth:eth bsc 0.0018` then `fund-publisher.ts bem`: PancakeSwap v3 BEM/WBNB (router `0x13f4…8Dd4`), then TapeOut's LayerZero adapter `0xa84b…5e72` to the X Layer OFT `0x60e6…3952` |

`fund-publisher.ts` simulates every transaction first, approves exact amounts, accepts only Relay's receiver
`0x4cd0…bc31` and a ≥ 95% value return, and refunds unused LayerZero fees to the publisher.

## 1. Deploy (`node --import tsx scripts/deploy/xlayer.ts <step>`)

| Step | Does | Checkpoint written |
|---|---|---|
| `processor` | createCPU "Afterlight", supply cap 1 (0.10 BEM) | processor address and number |
| `circuit` | 1 NAND (0.01 BEM), tape out the one-gate carrier circuit | circuit #1 |
| `open` | container (0.08 OKB); writes `deployments/xlayer-home.json` | container, name |
| build | `node --import tsx scripts/build/package.ts` (embeds the home) | manifest SHA-256 |
| `name` | DomainBinding `1.2.<n>.tape` (fee 0, 119 months) | paid-until |
| `publish` | about 2,570 transactions, 6 in flight; resumable; rewrites a corrupted partial file. Sends through one RPC for the whole run (`--rpc`; default: the first that answers as chain 196). Re-running it after a rebuild sends only changed files | per-file progress, totals |
| `verify` | every file read back through two operators (default OKX and dRPC; `--operators a,b`) and compared byte for byte; path count; holder; store implementation | the verified manifest hash |
| `lifeboat` | index of every chunk, proven before and after deployment | head, index hash |
| *(walkaway before sealing)* | `scripts/walkaway/run.ts --preset mainnet --url https://1-2-<n>.tapekit.org/ --address 0x007fee34d1095c8b6be44a9030bf6305ea366848` | browser request log, screenshots |
| `seal --i-approve-sealing` | **irreversible, separate approval**: deploys the seal, transfers circuit #1 | seal address |
| `card` | the recovery card (`deployments/xlayer-card.{json,md}`) | card |

**Mainnet run, 2026-12-06** (processor #494, circuit 1, container `0xC3A9…5a42`, name `1.2.494.tape`): the first publish of the 60 MB package took 2,569 transactions across several resumed runs (a lost network, a session restart, and once "unsettled top-level await" with no error; each resume replanned from chain state and resent nothing already confirmed). OKX's endpoint was unreachable from the operator machine that evening, so `--rpc https://rpc.xlayer.tech` and `--operators https://rpc.xlayer.tech,https://xlayer.drpc.org` were used. Later republishes changed only what was rebuilt: twice `index.html` (28 transactions, 0.00297 OKB each), then `index.html` and `afterlight.mjs` (39 transactions, 0.00411 OKB). The verify step's dRPC pass was rate-limited once (HTTP 429) after a day of full reads; with 8 retry rounds per provider it passed. Then, after the 12-07 release hardening, the final republish: 44 transactions, 0.00437 OKB (changed: both pages, the CLI, the reader, `RECOVER.md`, the manifest). **Final release: manifest `0x9fa286db…3d947bcf0`, 88 files, verified through rpc.xlayer.tech and dRPC at block 77,870,844; Lifeboat head `0x7a6416b7f003bdcec686e9ebafd68b19946db4e0`, index `0x3641a7f1…15cc662e` (2,598 chunks).** Standalone-reader cold start (163 s, 65/65 roots on Ethereum) and the mainnet walkaway (27 s, all forged claims rejected) pass ([evidence](results/lifeboat/)). Not sealed.

**Release 1.0.0 (2026-12-07):** manifest `0xac0c2b5d…b8863cec`, 114 files (adds the emergency page's fix, the
developer kit and the docs), 77 transactions, 0.00617 OKB; verified through rpc.xlayer.tech and dRPC at block
77,881,340; Lifeboat head `0xadf6d6d4842b30ca1e61fed3ded4422d6bae90b7`, index `0xc1ddb768…0452cd`. Not sealed.

**Release 1.0.1 (2026-12-07):** text-only corrections after npm publication; 36 transactions, 0.00335 OKB; manifest
`0x32d018f3bbc7d00e9092b13b6e79e04ba8ae6e78b649855c50ad0ea9b49131b9`, verified at block 77,902,095; Lifeboat head `0x183196be172dc4dd36e62d337d5a947654a0fcc5`, index `0xb8b1f09db0…`.

**Provisional builds stay readable; only the seal and the card define the release.** Earlier Lifeboat indexes are
immutable data contracts and remain on X Layer: heads `0x075a7250…19d03` (manifest `0x5dd14216…`) and
`0xba8276b6…d1e60b2c` (manifest `0xa6571c29…`), `0x7a6416b7…946db4e0` (manifest `0x9fa286db…`), `0xadf6d6d4…6bae90b7` (manifest `0xac0c2b5d…`, release 1.0.0). Each still rebuilds a genuine but superseded build, and readers verify
each against its own hashes. The canonical package is the one the seal pins after sealing (`0x32d018f3…b49131b9`,
release 1.0.1, unless it changes again), and the recovery card printed from that seal is the only identifier to share.

## 2. Independent verification (anyone, after publication)

```
# from the recovery card, with nothing else:
curl … eth_getCode <reader> | … > lifeboat.mjs; shasum -a 256 lifeboat.mjs        # must equal the card
node lifeboat.mjs --processor <processor> --manifest <manifest hash> --out afterlight --serve
node afterlight/afterlight.mjs verify --dir afterlight                               # 65/65 on Ethereum
node afterlight/afterlight.mjs lookup <address> --dir afterlight                     # unsigned claim + simulation
# or straight from X Layer:
node afterlight.mjs verify --container <container>      # through SiteRegistry
node afterlight.mjs verify --seal <seal>                # through the Lifeboat
```

## 3. Evidence for the submission

Addresses (processor, circuit, container, name, seal, Lifeboat head, reader data contract) and the recovery card;
the verify record; mainnet walkaway reports (gateway, `--source xlayer`, and after sealing `--source lifeboat`); a
mainnet cold start from the card; the fork evidence for destructive cases (store upgraded or deleted, container
rewrite, lying RPC, decoy seal); the mutation, adapter, portable-archive and benchmark results in `docs/results/`.

## 4. The demonstration

1. **A real chain shut down.** Blast's L2 is gone; its recovery site will close; 9,261 ETH and 8.85M DAI remain claimable on Ethereum.
2. **The original infrastructure disappears.** A fresh browser with blast.io, GitHub, Polygon and every Afterlight host blocked.
3. **Afterlight, on TapeOut and X Layer, still recovers.** The app loads from X Layer through TapeKit; a real Safe's claim is rebuilt on the device, accepted by Blast's contract in simulation, ready to send from the owner's wallet.
4. **Then challenge Afterlight itself.** Without the gateway: the recovery card, one `curl` for the reader, the whole app rebuilt and served locally. Without SiteRegistry (fork): the Lifeboat still rebuilds every file. With fraud: a tampered reader, a wrong card hash, a decoy seal and a lying node are each refused, for their own reason.
5. **Without X Layer:** a personal capsule, or the portable archive, still prepares the claim with Ethereum alone.
