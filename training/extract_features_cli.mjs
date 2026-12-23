#!/usr/bin/env node
// Node bridge called from Python during training, parity checks, and benchmarking.
// Guarantees ZERO train/serve feature skew by running the exact TypeScript feature extractor.
//
// Modes:
//   node training/extract_features_cli.mjs extract <in.jsonl> <out.jsonl>
//   node training/extract_features_cli.mjs verify-parity <parity_cases.json>
//   node training/extract_features_cli.mjs eval-batch <in.jsonl> <out.jsonl> [mode=auto|gbdt|heuristic]

import { createReadStream, createWriteStream, readFileSync } from "node:fs";
import {
  base64ToBytes,
  decodeModelBundle,
  extractBrand,
  extractFeatures,
  predictProb,
  predictRaw,
} from "../packages/brandxtract/src/index.ts";

// Stream JSONL splitting strictly on LF (0x0A) so U+2028/U+2029 inside HTML never splits a JSON record.
async function* iterJsonl(filePath) {
  let carry = "";
  for await (const chunk of createReadStream(filePath, { encoding: "utf8" })) {
    carry += chunk;
    let idx;
    while ((idx = carry.indexOf("\n")) !== -1) {
      const line = carry.slice(0, idx).trim();
      carry = carry.slice(idx + 1);
      if (line) yield JSON.parse(line);
    }
  }
  if (carry.trim()) yield JSON.parse(carry.trim());
}

const [, , cmd, arg1, arg2, arg3] = process.argv;

if (cmd === "extract") {
  const out = createWriteStream(arg2, "utf8");
  let count = 0;
  for await (const rec of iterJsonl(arg1)) {
    const feat = extractFeatures(rec.html || "", {
      url: rec.url,
      stylesheets: rec.stylesheets || [],
    });
    out.write(
      JSON.stringify({
        url: rec.url,
        oracle: rec.oracle,
        features: feat,
      }) + "\n",
    );
    count++;
  }
  await new Promise((res) => out.end(res));
  console.log(`Extracted serving-identical features for ${count} sites -> ${arg2}`);
} else if (cmd === "verify-parity") {
  const payload = JSON.parse(readFileSync(arg1, "utf8"));
  const models = decodeModelBundle(base64ToBytes(payload.weightsB64));
  let maxRawDiff = 0;
  let maxProbDiff = 0;
  let checked = 0;
  for (const tc of payload.cases) {
    const m = models.get(tc.model);
    if (!m) throw new Error(`Missing model ${tc.model} in BXG1 bundle`);
    const raw = predictRaw(m, tc.features);
    const prob = predictProb(m, tc.features);
    maxRawDiff = Math.max(maxRawDiff, Math.abs(raw - tc.expectedRaw));
    maxProbDiff = Math.max(maxProbDiff, Math.abs(prob - tc.expectedProb));
    checked++;
  }
  console.log(
    JSON.stringify({
      ok: maxProbDiff < 0.015,
      checked,
      maxRawDiff: Number(maxRawDiff.toFixed(6)),
      maxProbDiff: Number(maxProbDiff.toFixed(6)),
    }),
  );
  if (maxProbDiff >= 0.015) process.exit(2);
} else if (cmd === "eval-batch") {
  const mode = arg3 || "auto";
  const out = createWriteStream(arg2, "utf8");
  const latencies = [];

  const evalNaive = (html, url, stylesheets) => {
    const feat = extractFeatures(html, { url, stylesheets });
    // Naive baseline: pick candidates strictly by raw occurrence order/frequency without role scoring.
    const bg = feat.colors[0] ?? null;
    const text = feat.colors[1] ?? bg;
    const surface = feat.colors[2] ?? null;
    // First chromatic candidate by frequency (chroma > 0.04), else colors[2]
    const primary = feat.colors.find((c) => c.oklch[1] > 0.04) ?? feat.colors[2] ?? bg;
    const heading = feat.fonts[0] ?? null;
    const logo = feat.logos[0] ?? null;
    return {
      colors: {
        primary: primary ? { hex: primary.hex } : null,
        background: bg ? { hex: bg.hex } : null,
        surface: surface ? { hex: surface.hex } : null,
        text: text ? { hex: text.hex } : null,
      },
      fonts: { heading: heading ? { family: heading.family } : null },
      logo: logo ? { kind: logo.kind, url: logo.url } : null,
    };
  };

  for await (const rec of iterJsonl(arg1)) {
    const t0 = performance.now();
    const pred =
      mode === "naive"
        ? evalNaive(rec.html || "", rec.url, rec.stylesheets || [])
        : extractBrand(rec.html || "", {
            url: rec.url,
            stylesheets: rec.stylesheets || [],
            mode,
          });
    const ms = performance.now() - t0;
    latencies.push(ms);
    out.write(JSON.stringify({ url: rec.url, oracle: rec.oracle, pred, latencyMs: ms }) + "\n");
  }
  await new Promise((res) => out.end(res));
  latencies.sort((a, b) => a - b);
  const p50 = latencies[Math.floor(latencies.length * 0.5)] || 0;
  const p95 = latencies[Math.floor(latencies.length * 0.95)] || 0;
  console.log(
    JSON.stringify({
      mode,
      sites: latencies.length,
      p50Ms: Number(p50.toFixed(2)),
      p95Ms: Number(p95.toFixed(2)),
    }),
  );
} else {
  console.error("Usage: extract_features_cli.mjs <extract|verify-parity|eval-batch> ...");
  process.exit(1);
}
