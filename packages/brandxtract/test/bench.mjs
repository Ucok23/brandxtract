#!/usr/bin/env node
// Local latency & throughput benchmark for brandxtract (median, p95, throughput).

import { extractBrand } from "../src/index.ts";

// Realistic ~45 KB HTML + inline CSS payload simulating a modern SaaS landing page.
const REPEAT_CARDS = Array.from(
  { length: 60 },
  (_, i) =>
    `<div class="card bg-slate-900 border-slate-800 rounded-xl p-6"><h3 class="text-slate-100">Feature ${i}</h3><p class="text-slate-400">Fast edge execution with deterministic parsing and zero browser overhead.</p><a class="btn bg-indigo-500 text-white rounded-lg" href="/f/${i}">Learn more</a></div>`,
).join("\n");

const SAMPLE_HTML = `<!doctype html>
<html class="bg-slate-950 text-slate-50">
<head>
  <title>Acme Edge — Programmable Design Systems</title>
  <meta name="theme-color" content="#6366f1" />
  <meta property="og:site_name" content="Acme Edge" />
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:wght@700&family=Inter:wght@400;600&display=swap" />
  <style>
    :root { --primary: #6366f1; --secondary: #22d3ee; --bg: #020617; --surface: #0f172a; --text: #f8fafc; --muted: #94a3b8; }
    body { background: var(--bg); color: var(--text); font-family: "Inter", sans-serif; }
    h1, h2 { font-family: "Bricolage Grotesque", sans-serif; }
    .btn { background: var(--primary); border-radius: 10px; }
  </style>
</head>
<body>
  <header class="bg-slate-900"><a href="/"><svg class="logo" width="128" height="28"><circle cx="14" cy="14" r="12" fill="#6366f1"/></svg></a></header>
  <main><h1>Ship consistent brands everywhere</h1>${REPEAT_CARDS}</main>
</body>
</html>`;

// Warmup JIT
for (let i = 0; i < 20; i++) extractBrand(SAMPLE_HTML, { url: "https://acme.dev" });

const RUNS = 200;
const times = [];
let last;
for (let i = 0; i < RUNS; i++) {
  const t0 = performance.now();
  last = extractBrand(SAMPLE_HTML, { url: "https://acme.dev" });
  times.push(performance.now() - t0);
}
times.sort((a, b) => a - b);

const p50 = times[Math.floor(RUNS * 0.5)];
const p95 = times[Math.floor(RUNS * 0.95)];
const avg = times.reduce((a, b) => a + b, 0) / RUNS;

console.log(`Payload size : ${(Buffer.byteLength(SAMPLE_HTML) / 1024).toFixed(1)} KB`);
console.log(`Candidates   : ${last.meta.candidateCounts.colors} colors, ${last.meta.candidateCounts.fonts} fonts, ${last.meta.candidateCounts.logos} logos`);
console.log(`Latency (ms) : median ${p50.toFixed(2)} ms | p95 ${p95.toFixed(2)} ms | avg ${avg.toFixed(2)} ms`);
console.log(`Throughput   : ${(1000 / avg).toFixed(0)} pages/sec (single CPU core)`);
console.log(`Extracted    : primary=${last.colors.primary?.hex}, bg=${last.colors.background?.hex}, text=${last.colors.text?.hex}, heading=${last.fonts.heading?.family}`);
