# Afterlight recovery card

Keep this card. With it and any X Layer node you can rebuild the whole recovery package, without TapeOut's site store,
names or gateways, GitHub, or any Afterlight server.

| | |
|---|---|
| Processor (circuit 1) | `0xeb8fd696dB3659713FDfcd582D676ecFac688fc1` |
| Seal | `0x9a7cb04e3b9fbbcfd145a14ab25daae7a1aa3692` |
| Manifest SHA-256 | `0x9fa286dbbab12541a88303608d8c25e4a9940b0465de21a0bf6500e3d947bcf0` |
| Reader data contract | `0x1a873716755d6a6f56ea30d92989a6f46b3398bd` |
| Reader SHA-256 | `0x8865b0cb1d6d1b0245802545e50dc3c6280b22ca4c3f0f67683f538a7570e550` |

1. Get the reader from X Layer and check it:
   ```
   curl -s -X POST http://127.0.0.1:8548 -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"eth_getCode","params":["0x1a873716755d6a6f56ea30d92989a6f46b3398bd","latest"]}' | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(Buffer.from(JSON.parse(s).result.slice(4),"hex")))' > lifeboat.mjs
   shasum -a 256 lifeboat.mjs   # must print 8865b0cb1d6d1b0245802545e50dc3c6280b22ca4c3f0f67683f538a7570e550
   ```
2. Rebuild and check every file against the manifest above, then serve the app locally:
   ```
   node lifeboat.mjs --processor 0xeb8fd696dB3659713FDfcd582D676ecFac688fc1 --manifest 0x9fa286dbbab12541a88303608d8c25e4a9940b0465de21a0bf6500e3d947bcf0 --rpc http://127.0.0.1:8548 --out afterlight --serve
   ```
3. Check the archive against Ethereum: `node afterlight/afterlight.mjs verify --dir afterlight`
