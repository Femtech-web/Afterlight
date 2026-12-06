// Create the publisher key in .secrets/ (git-ignored). Prints only the address.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const file = ".secrets/publisher.json";
if (existsSync(file)) throw new Error(`${file} exists; refusing to overwrite`);
const privateKey = generatePrivateKey();
mkdirSync(".secrets", { recursive: true, mode: 0o700 });
writeFileSync(file, JSON.stringify({ privateKey, address: privateKeyToAccount(privateKey).address }), { mode: 0o600 });
console.log(privateKeyToAccount(privateKey).address);
