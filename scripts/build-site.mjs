#!/usr/bin/env node
// Builds packages/brandxtract/dist/ and assembles the static site bundle into `_site/`
// (or `--out <dir>`, e.g. `apps/worker/public` for Cloudflare Workers static assets).

import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(import.meta.url), "..", "..");
const outFlagIdx = process.argv.indexOf("--out");
const outDir = outFlagIdx !== -1 && process.argv[outFlagIdx + 1]
  ? resolve(process.cwd(), process.argv[outFlagIdx + 1])
  : join(root, "_site");

execFileSync(process.execPath, [join(root, "packages/brandxtract/scripts/build.mjs")], {
  stdio: "inherit",
});

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

cpSync(join(root, "apps/site"), outDir, { recursive: true });
cpSync(join(root, "packages/brandxtract/dist"), join(outDir, "dist"), { recursive: true });

console.log(`Assembled static site -> ${outDir}`);
