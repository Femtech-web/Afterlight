# Afterlight recovery card

Keep this card. With it and any X Layer node you can rebuild the whole recovery package, without TapeOut's site store,
names or gateways, GitHub, or any Afterlight server.

| | |
|---|---|
| Processor (circuit 1) | `0xeb8fd696dB3659713FDfcd582D676ecFac688fc1` |
| Seal | `0xbea4839e8c7e2451dadc7e3af7d13bbc0354bfea` |
| Manifest SHA-256 | `0xa6571c296e20de6d616f560748fa5b0751efb49243d268db58f3873d2c65a170` |
| Reader data contract | `0x69364d10b15034fd3a9111c31ea3719bed724605` |
| Reader SHA-256 | `0xff17802c10e30a4da795abd79da1f726635167d7525badefcd5be9dba0f6d534` |

1. Get the reader from X Layer and check it:
   ```
   curl -s -X POST http://127.0.0.1:8548 -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"eth_getCode","params":["0x69364d10b15034fd3a9111c31ea3719bed724605","latest"]}' | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(Buffer.from(JSON.parse(s).result.slice(4),"hex")))' > lifeboat.mjs
   shasum -a 256 lifeboat.mjs   # must print ff17802c10e30a4da795abd79da1f726635167d7525badefcd5be9dba0f6d534
   ```
2. Rebuild and check every file against the manifest above, then serve the app locally:
   ```
   node lifeboat.mjs --processor 0xeb8fd696dB3659713FDfcd582D676ecFac688fc1 --manifest 0xa6571c296e20de6d616f560748fa5b0751efb49243d268db58f3873d2c65a170 --rpc http://127.0.0.1:8548 --out afterlight --serve
   ```
3. Check the archive against Ethereum: `node afterlight/afterlight.mjs verify --dir afterlight`
