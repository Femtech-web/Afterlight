// Write the expected AfterlightSeal runtime code fingerprint (immutables zeroed) for the CLI and app.
import { readFileSync, writeFileSync } from "node:fs";
import { keccak_256 } from "@noble/hashes/sha3.js";
const art = JSON.parse(readFileSync("contracts/evm/out/AfterlightSeal.sol/AfterlightSeal.json", "utf8"));
const refs = Object.values(art.deployedBytecode.immutableReferences).flat().map((r) => [r.start, r.length]);
const code = Buffer.from(art.deployedBytecode.object.slice(2), "hex");
for (const [s, l] of refs) code.fill(0, s, s + l);
writeFileSync("packages/cli/src/seal-code.json", JSON.stringify({ hash: "0x" + Buffer.from(keccak_256(code)).toString("hex"), refs }) + "\n");
