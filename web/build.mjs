// Build the recovery app (Next.js static export, Tailwind) into one self-contained index.html: every script and the
// stylesheet are inlined, so the page works from a saved file, a TapeKit gateway or the Lifeboat with nothing else.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const [out = "build/package/index.html", homePath] = process.argv.slice(2);
const home = homePath ? JSON.stringify(JSON.parse(readFileSync(homePath, "utf8"))) : "null";
// Expected AfterlightSeal runtime code, with immutable slots zeroed, so the app recognises only a genuine seal.
const art = JSON.parse(readFileSync("contracts/evm/out/AfterlightSeal.sol/AfterlightSeal.json", "utf8"));
const refs = Object.values(art.deployedBytecode.immutableReferences).flat().map((r) => [r.start, r.length]);
const code = Buffer.from(art.deployedBytecode.object.slice(2), "hex");
for (const [s, l] of refs) code.fill(0, s, s + l);
const { keccak_256 } = await import("@noble/hashes/sha3.js");
const sealCode = JSON.stringify({ hash: "0x" + Buffer.from(keccak_256(code)).toString("hex"), refs });

const require = createRequire(import.meta.url);
execFileSync(process.execPath, [require.resolve("next/dist/bin/next"), "build", "--webpack", "web"], {
  stdio: ["ignore", "inherit", "inherit"],
  env: { ...process.env, AFTERLIGHT_HOME: home, AFTERLIGHT_SEAL_CODE: sealCode, NEXT_TELEMETRY_DISABLED: "1" },
});

const { default: postcss } = await import("postcss");
const { default: tailwind } = await import("@tailwindcss/postcss");
const tw = async (from) => (await postcss([tailwind({ optimize: { minify: true } })]).process(readFileSync(from, "utf8"), { from })).css;
const css = await tw("web/app/globals.css");
const external = (html, name) => {
  if (/(src|href)="\/_next\//.test(html)) throw new Error(`${name} still references /_next/ files`);
  if (/<(script|link|img|iframe)[^>]+(src|href)="(https?:)?\/\//i.test(html)) throw new Error(`${name} references an external resource`);
};

// Scripts move to the end of the body in their original order and run once the page is parsed; preload hints and the
// legacy-browser polyfill (nomodule) are dropped.
const asset = (p) => readFileSync(join("web/out", p), "utf8");
let html = asset("index.html");
const scripts = [];
html = html.replace(/<script([^>]*?) src="(\/_next\/[^"]+)"([^>]*)><\/script>/g, (_, a, src, b) => {
  if (!/nomodule/i.test(a + b)) scripts.push(`<script>${asset(src).replace(/<\/script/gi, "<\\/script")}</script>`);
  return "";
});
html = html.replace(/<link[^>]+href="\/_next\/[^"]*"[^>]*>/g, "");
html = html.replace("</head>", () => `<style>${css}</style></head>`).replace("</body>", () => `${scripts.join("")}</body>`);
external(html, "index.html");
mkdirSync(out.replace(/\/[^/]+$/, ""), { recursive: true });
writeFileSync(out, html);
console.log(`${out}: ${html.length} bytes (${scripts.length} scripts and ${css.length} bytes of CSS inlined)`);

// recover.html: the emergency page, no framework, same web/lib code.
const { build } = await import("esbuild");
const js = (await build({
  entryPoints: ["web/emergency/recover.ts"], bundle: true, minify: true, format: "iife", target: "es2020", write: false, legalComments: "none",
  define: { "process.env.AFTERLIGHT_HOME": JSON.stringify(home), "process.env.AFTERLIGHT_SEAL_CODE": JSON.stringify(sealCode) },
})).outputFiles[0].text;
const ecss = await tw("web/emergency/recover.css");
const emergency = readFileSync("web/emergency/recover.html", "utf8").replace("/*CSS*/", () => ecss).replace("/*JS*/", () => js.replace(/<\/script/gi, "<\\/script"));
external(emergency, "recover.html");
const eout = join(out.replace(/\/[^/]+$/, ""), "recover.html");
writeFileSync(eout, emergency);
console.log(`${eout}: ${emergency.length} bytes (no framework; ${ecss.length} bytes of CSS)`);
