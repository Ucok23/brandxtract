#!/usr/bin/env node
// Zero-dependency ESM build script using Node's native `stripTypeScriptTypes`.
// Emits clean ESM `.js` files to `dist/` and prints exact raw, gzip, and brotli sizes.

import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, gzipSync } from "node:zlib";

const pkgDir = resolve(fileURLToPath(import.meta.url), "..", "..");
const srcDir = join(pkgDir, "src");
const distDir = join(pkgDir, "dist");

rmSync(distDir, { recursive: true, force: true });
mkdirSync(distDir, { recursive: true });

const files = readdirSync(srcDir).filter((f) => f.endsWith(".ts") && !f.endsWith(".d.ts"));

function compactJs(code, isWeights) {
  let out = code.replace(/(from\s+["']\.\/[^"']+)\.ts(["'])/g, "$1.js$2");
  if (!isWeights) {
    out = out.replace(/^\s*\/\/.*$/gm, "");
  }
  return out.replace(/\n{2,}/g, "\n").trim() + "\n";
}

let totalRaw = 0;
let coreConcat = "";

for (const file of files) {
  const rawTs = readFileSync(join(srcDir, file), "utf8");
  const stripped = stripTypeScriptTypes(rawTs);
  const js = compactJs(stripped, file === "weights.ts");
  const outName = file.replace(/\.ts$/, ".js");
  writeFileSync(join(distDir, outName), js, "utf8");
  const bytes = Buffer.byteLength(js, "utf8");
  totalRaw += bytes;
  if (outName !== "fetch.js") coreConcat += js;
}

const coreBuf = Buffer.from(coreConcat, "utf8");
const gz = gzipSync(coreBuf, { level: 9 }).byteLength;
const br = brotliCompressSync(coreBuf).byteLength;

console.log(`Built ${files.length} files into packages/brandxtract/dist/`);
console.log(
  `Core runtime + weights: ${(coreBuf.byteLength / 1024).toFixed(1)} KB raw | ${(gz / 1024).toFixed(1)} KB gzip | ${(br / 1024).toFixed(1)} KB brotli (all files: ${(totalRaw / 1024).toFixed(1)} KB raw)`,
);
