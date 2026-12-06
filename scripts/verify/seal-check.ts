// Check whether a package home is held by a genuine AfterlightSeal pinning the given manifest.
import { readFileSync } from "node:fs";
import { checkSeal } from "../../packages/cli/src/seal.ts";

const [homeFile, manifestSha, rpc] = process.argv.slice(2);
console.log(JSON.stringify(await checkSeal(JSON.parse(readFileSync(homeFile!, "utf8")), manifestSha!, [rpc!]), null, 1));
