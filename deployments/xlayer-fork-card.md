# Afterlight recovery card

Keep this card. With it and any X Layer node you can rebuild the whole recovery package, without TapeOut's site store,
names or gateways, GitHub, or any Afterlight server.

| | |
|---|---|
| Processor (circuit 1) | `0xFeAc623d23146f6b423d7dBF4F757D0699EF66Ba` |
| Seal | `0xc93f0796f0b3e08ff845554cc575a0ff61bace1f` |
| Manifest SHA-256 | `0x9cd4e6d6237c1a062839352bd46564ba9d5c1478cef6e8752e964ce947f2fbea` |
| Reader data contract | `0x20734b1b04381f4873fdc98ecbdc2ce25ba6faca` |
| Reader SHA-256 | `0x761172ff591ac35f84bd8c552c502ce081b0ef1888aa95ce113b0449b5f3ba85` |

1. Get the reader from X Layer and check it:
   ```
   curl -s -X POST http://127.0.0.1:8548 -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"eth_getCode","params":["0x20734b1b04381f4873fdc98ecbdc2ce25ba6faca","latest"]}' | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(Buffer.from(JSON.parse(s).result.slice(4),"hex")))' > lifeboat.mjs
   shasum -a 256 lifeboat.mjs   # must print 761172ff591ac35f84bd8c552c502ce081b0ef1888aa95ce113b0449b5f3ba85
   ```
2. Rebuild and check every file against the manifest above, then serve the app locally:
   ```
   node lifeboat.mjs --processor 0xFeAc623d23146f6b423d7dBF4F757D0699EF66Ba --manifest 0x9cd4e6d6237c1a062839352bd46564ba9d5c1478cef6e8752e964ce947f2fbea --rpc http://127.0.0.1:8548 --out afterlight --serve
   ```
3. Check the archive against Ethereum: `node afterlight/afterlight.mjs verify --dir afterlight`
