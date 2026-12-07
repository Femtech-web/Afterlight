// Proves the deployment environment controls the publisher: signs a dated statement with .secrets/publisher.json and
// checks the signature recovers to the publisher address. The key is never printed; the signature is public.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { verifyMessage, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const account = privateKeyToAccount(JSON.parse(readFileSync(".secrets/publisher.json", "utf8")).privateKey as Hex);
const message = `Afterlight publisher control check, ${new Date().toISOString()}: this key publishes the Afterlight Blast recovery package on X Layer.`;
const signature = await account.signMessage({ message });
const ok = await verifyMessage({ address: account.address, message, signature });
mkdirSync("docs/results", { recursive: true });
writeFileSync("docs/results/publisher-control.json", JSON.stringify({ address: account.address, message, signature, verifies: ok }, null, 1));
console.log(JSON.stringify({ address: account.address, verifies: ok }));
