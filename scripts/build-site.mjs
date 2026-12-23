#!/usr/bin/env node
// Builds packages/brandxtract/dist/ and assembles the static GitHub Pages bundle into _site/.
// Zero external dependencies; safe in GitHub Actions and local dev.

import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(import.meta.url), "..", "..");
const outDir = join(root, "_site");

execFileSync(process.execPath, [join(root, "packages/brandxtract/scripts/build.mjs")], {
  stdio: "inherit",
});

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

cpSync(join(root, "apps/site"), outDir, { recursive: true });
cpSync(join(root, "packages/brandxtract/dist"), join(outDir, "dist"), { recursive: true });
// Disable Jekyll processing on GitHub Pages so files and folders are served verbatim.
writeFileSync(join(outDir, ".nojekyll"), "", "utf8");

console.log(`Assembled static GitHub Pages site -> ${outDir}`);
