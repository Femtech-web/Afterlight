// Release artifacts from a built package (run scripts/build/package.ts first):
//   build/release/afterlight-sdk/ and its npm tarball (published only with the maintainer's npm credentials), and
//   build/release/assets/ for a GitHub Release (the files a user or reviewer needs, with SHA256SUMS).
//   node scripts/release/build.mjs [--package build/package]
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";

const VERSION = "1.0.0";
const pkgDir = process.argv.includes("--package") ? process.argv[process.argv.indexOf("--package") + 1] : "build/package";
const out = "build/release";
rmSync(out, { recursive: true, force: true });

const sdk = join(out, "afterlight-sdk");
mkdirSync(join(sdk, "examples"), { recursive: true });
copyFileSync(join(pkgDir, "sdk/afterlight-sdk.mjs"), join(sdk, "afterlight-sdk.mjs"));
copyFileSync("LICENSE", join(sdk, "LICENSE"));
writeFileSync(join(sdk, "examples/wallet-integration.mjs"), readFileSync("examples/wallet-integration.mjs", "utf8").replace('"../sdk/afterlight-sdk.mjs"', '"afterlight-sdk"'));
writeFileSync(join(sdk, "package.json"), JSON.stringify({
  name: "afterlight-sdk", version: VERSION, description: "Blockchain recovery that outlives the app: discover, prove, prepare and preserve claims from Afterlight recovery packages. No backend.",
  type: "module", main: "./afterlight-sdk.mjs", exports: { ".": "./afterlight-sdk.mjs" }, files: ["afterlight-sdk.mjs", "examples", "README.md", "LICENSE"],
  engines: { node: ">=22" }, license: "MIT", repository: { type: "git", url: "git+https://github.com/Femtech-web/Afterlight.git", directory: "packages/sdk" },
  keywords: ["recovery", "blast", "merkle", "tapeout", "x-layer", "ethereum"],
}, null, 2) + "\n");
writeFileSync(join(sdk, "README.md"), readFileSync("docs/SDK.md", "utf8").replace(/\]\(([A-Z-]+)\.md\)/g, "](https://github.com/Femtech-web/Afterlight/blob/main/docs/$1.md)"));
execFileSync("npm", ["pack", "--pack-destination", resolve(out)], { cwd: sdk, stdio: ["ignore", "ignore", "inherit"] });

const assets = join(out, "assets");
mkdirSync(assets, { recursive: true });
const files = { "index.html": "index.html", "recover.html": "recover.html", "afterlight.mjs": "afterlight.mjs", "lifeboat.mjs": "lifeboat.mjs", "afterlight.json": "afterlight.json", "afterlight-sdk.mjs": "sdk/afterlight-sdk.mjs", "wallet-integration.mjs": "examples/wallet-integration.mjs" };
for (const [name, from] of Object.entries(files)) copyFileSync(join(pkgDir, from), join(assets, name));
copyFileSync(join(out, `afterlight-sdk-${VERSION}.tgz`), join(assets, `afterlight-sdk-${VERSION}.tgz`));
const sums = [...Object.keys(files), `afterlight-sdk-${VERSION}.tgz`].map((n) => `${createHash("sha256").update(readFileSync(join(assets, n))).digest("hex")}  ${n}`).join("\n") + "\n";
writeFileSync(join(assets, "SHA256SUMS"), sums);
const manifestSha = createHash("sha256").update(readFileSync(join(pkgDir, "afterlight.json"))).digest("hex");
console.log(JSON.stringify({ version: VERSION, manifestSha256: `0x${manifestSha}`, npmTarball: join(out, `afterlight-sdk-${VERSION}.tgz`), assets }, null, 1));
