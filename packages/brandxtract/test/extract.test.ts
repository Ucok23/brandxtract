import assert from "node:assert/strict";
import test from "node:test";
import {
  COLOR_FEATURE_NAMES,
  FONT_FEATURE_NAMES,
  LOGO_FEATURE_NAMES,
  decodeModelBundle,
  encodeModelBundle,
  extractBrand,
  extractFeatures,
  setCustomModelBundle,
} from "../src/index.ts";

const LIGHT_SAAS_HTML = `<!doctype html>
<html>
<head>
  <title>KartaCloud — Fast Billing Infrastructure</title>
  <meta name="theme-color" content="#4f46e5" />
  <meta property="og:site_name" content="KartaCloud" />
  <meta name="description" content="Programmable invoicing and tax compliance for teams." />
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@600;700&family=Inter:wght@400;500&display=swap" />
  <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
  <style>
    :root {
      --color-primary: #4f46e5;
      --color-secondary: #06b6d4;
      --color-bg: #ffffff;
      --color-surface: #f8fafc;
      --color-text: #0f172a;
      --color-muted: #64748b;
      --color-error: #ef4444;
      --font-heading: "Plus Jakarta Sans", sans-serif;
      --font-body: "Inter", sans-serif;
      --radius: 12px;
    }
    body { background-color: var(--color-bg); color: var(--color-text); font-family: var(--font-body); }
    h1, h2 { font-family: var(--font-heading); color: #0f172a; }
    .card { background: #f8fafc; border-radius: 12px; }
    .btn-primary { background-color: #4f46e5; color: #ffffff; border-radius: 12px; }
    .error-banner { background-color: #ef4444; color: #ffffff; }
  </style>
</head>
<body>
  <header>
    <a href="/"><img class="navbar-brand logo" src="/logo.svg" alt="KartaCloud Logo" width="140" height="32" /></a>
  </header>
  <main>
    <h1>Billing made effortless</h1>
    <div class="card">
      <button class="btn-primary">Start Free Trial</button>
    </div>
  </main>
</body>
</html>`;

const DARK_TAILWIND_HTML = `<!doctype html>
<html class="bg-slate-950 text-slate-50">
<head>
  <title>NeonForge | Edge Compute Runtime</title>
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@700&family=JetBrains+Mono&display=swap" />
</head>
<body class="bg-slate-950 text-slate-50">
  <header class="bg-slate-900">
    <a href="/">
      <svg class="brand-logo" width="120" height="28" viewBox="0 0 120 28">
        <rect width="24" height="24" fill="#38bdf8" />
      </svg>
    </a>
  </header>
  <main>
    <h1 class="text-slate-50">Deploy to 300 cities in 10ms</h1>
    <div class="card bg-slate-900 rounded-xl border-slate-800">
      <p class="text-slate-400">Zero cold starts on WebAssembly isolates.</p>
      <button class="cta bg-sky-400 text-slate-950 rounded-xl">Deploy Now</button>
    </div>
  </main>
</body>
</html>`;

test("extractBrand accurately extracts light SaaS design tokens and ignores error red", () => {
  const b = extractBrand(LIGHT_SAAS_HTML, { url: "https://kartacloud.io" });
  assert.equal(b.theme, "light");
  assert.equal(b.colors.background?.hex, "#ffffff");
  assert.equal(b.colors.primary?.hex, "#4f46e5");
  assert.equal(b.colors.text?.hex, "#0f172a");
  assert.equal(b.colors.surface?.hex, "#f8fafc");
  assert.equal(b.fonts.heading?.family, "Plus Jakarta Sans");
  assert.equal(b.fonts.body?.family, "Inter");
  assert.equal(b.logo?.url, "https://kartacloud.io/logo.svg");
  assert.equal(b.radius, 12);
  assert.equal(b.meta.name, "KartaCloud");
  assert.equal(b.cssVars["--ds-color-primary"], "#4f46e5");
  assert.ok(b.meta.latencyMs < 50);
});

test("extractBrand handles dark Tailwind sites with inline SVG logos", () => {
  const b = extractBrand(DARK_TAILWIND_HTML, { url: "https://neonforge.dev" });
  assert.equal(b.theme, "dark");
  assert.equal(b.colors.background?.hex, "#020617");
  assert.equal(b.colors.primary?.hex, "#38bdf8");
  assert.equal(b.colors.text?.hex, "#f8fafc");
  assert.equal(b.fonts.heading?.family, "Space Grotesk");
  assert.equal(b.fonts.mono?.family, "JetBrains Mono");
  assert.equal(b.logo?.kind, "inline-svg");
  assert.ok(b.logo?.svg?.includes("<svg"));
  assert.equal(b.radius, 12);
});

test("extractFeatures returns stable fixed-length numeric vectors matching feature names", () => {
  const f = extractFeatures(LIGHT_SAAS_HTML, { url: "https://kartacloud.io" });
  assert.ok(f.colors.length >= 5);
  assert.ok(f.fonts.length >= 2);
  assert.ok(f.logos.length >= 2);
  for (const row of f.colors) {
    assert.equal(row.features.length, COLOR_FEATURE_NAMES.length);
    for (const v of row.features) assert.ok(Number.isFinite(v));
  }
  for (const row of f.fonts) assert.equal(row.features.length, FONT_FEATURE_NAMES.length);
  for (const row of f.logos) assert.equal(row.features.length, LOGO_FEATURE_NAMES.length);
});

test("extractBrand switches cleanly to GBDT engine when quantized bundle is loaded", () => {
  const bytes = encodeModelBundle([
    {
      name: "color_primary",
      baseScore: 0,
      numFeatures: COLOR_FEATURE_NAMES.length,
      trees: [{ feature: 8, threshold: 0.5, left: { value: -2.0 }, right: { value: 3.0 } }], // theme-color feature
    },
  ]);
  setCustomModelBundle(decodeModelBundle(bytes));
  try {
    const b = extractBrand(LIGHT_SAAS_HTML, { url: "https://kartacloud.io" });
    assert.equal(b.meta.engine, "gbdt");
    assert.equal(b.colors.primary?.hex, "#4f46e5");
  } finally {
    setCustomModelBundle(null);
  }
});
