// Bundle the recovery app into one self-contained index.html (no external scripts, styles or fonts).
import { build } from "esbuild";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

const [out = "build/package/index.html", homePath] = process.argv.slice(2);
const home = homePath ? readFileSync(homePath, "utf8") : "null";
// Expected AfterlightSeal runtime code, with immutable slots zeroed, so the app recognises only a genuine seal.
const art = JSON.parse(readFileSync("contracts/evm/out/AfterlightSeal.sol/AfterlightSeal.json", "utf8"));
const refs = Object.values(art.deployedBytecode.immutableReferences).flat().map((r) => [r.start, r.length]);
const code = Buffer.from(art.deployedBytecode.object.slice(2), "hex");
for (const [s, l] of refs) code.fill(0, s, s + l);
const { keccak_256 } = await import("@noble/hashes/sha3.js");
const sealCode = JSON.stringify({ hash: "0x" + Buffer.from(keccak_256(code)).toString("hex"), refs });
const res = await build({
  entryPoints: ["web/src/main.ts"], bundle: true, minify: true, format: "iife", target: "es2022", write: false,
  define: { __HOME__: home, __SEAL_CODE__: sealCode }, legalComments: "none",
});
const js = res.outputFiles[0].text;
const css = readFileSync("web/styles.css", "utf8");
const html = readFileSync("web/index.html", "utf8").replace("/*CSS*/", () => css).replace("/*JS*/", () => js.replace(/<\/script/gi, "<\\/script"));
mkdirSync(out.replace(/\/[^/]+$/, ""), { recursive: true });
writeFileSync(out, html);
console.log(`${out}: ${html.length} bytes`);
