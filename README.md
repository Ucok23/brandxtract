# brandxtract

Tiny, zero-dependency ML brand design-token extractor (**colors, theme, typography, logo, border-radius, and `--ds-*` CSS custom properties**) from raw HTML & CSS — running in **milliseconds on CPU** with **no browser, no `jsdom`, and no LLM API calls**.

Runs identically in **Node.js 20+**, **Cloudflare Workers**, and **browsers** (**60.4 KB gzip / 54.0 KB brotli** including all 9 quantized LightGBM models).

- **Live Playground, Docs & Edge API**: https://brandextract.rekarta.com
- **Repository**: https://github.com/Ucok23/brandxtract

---

## How to Use (Not Yet on npm)

`brandxtract` has **zero runtime dependencies** and compiles to 9 plain ES module files (`60.4 KB` gzip). Pick whichever option fits your stack:

### 1. Clone & Build Locally (Node 20+, Cloudflare Workers, Bundlers)

```bash
git clone https://github.com/Ucok23/brandxtract.git
cd brandxtract
node packages/brandxtract/scripts/build.mjs   # emits packages/brandxtract/dist/*.js
```

Import directly from `dist/` (or reference `"brandxtract": "file:../brandxtract/packages/brandxtract"` in `package.json`):

```ts
import { extractBrand } from "./packages/brandxtract/dist/index.js";

const brand = extractBrand(html, {
  url: "https://stripe.com",        // optional: resolves relative logo URLs (never fetched)
  stylesheets: [mainCss],           // optional: external CSS strings if already fetched
});

console.log(brand.theme);               // "light" | "dark"
console.log(brand.colors.primary?.hex); // "#635bff"
console.log(brand.fonts.heading);       // { family: "Sohne", ... }
console.log(brand.cssVars);             // { "--ds-color-primary": "#635bff", ... }
```

### 2. Fetch Any Live URL Directly (Node 20+ / Cloudflare Workers)

```ts
import { fetchBrand } from "./packages/brandxtract/dist/fetch.js";

const brand = await fetchBrand("https://linear.app", { maxStylesheets: 3, timeoutMs: 8000 });
```

### 3. Direct ES Module Import in Browser / Deno (Zero Install)

Import directly from the Cloudflare Worker static bundle:

```html
<script type="module">
  import { extractBrand } from "https://brandextract.rekarta.com/dist/index.js";
  console.log(extractBrand(html, { url: "https://example.com" }).cssVars);
</script>
```

Or call the live Edge JSON API directly:

```bash
curl "https://brandextract.rekarta.com/api/extract?url=https://stripe.com"
```

### 4. Vendor `dist/` Into Your Own Repo

Copy `packages/brandxtract/dist/` + `packages/brandxtract/index.d.ts` into `src/vendor/brandxtract/`. Zero `npm install`, zero build plugins, zero native binaries.

---

## Held-Out Benchmark (130 Unique Real Websites)

Trained on **732 deduplicated websites** (from 862 unique Tranco + curated seed sites, 5-fold GroupKFold CV, 9 quantized LightGBM models / 612 trees in `BXG1` binary format) and evaluated on **130 strictly held-out unseen websites** against a Playwright Computed-Style Oracle (OKLab $\Delta E < 0.065$):

| Method | Theme (L/D) | Primary Acc (ΔE) | Background Acc | Surface Acc | Text Acc | Heading Font | Logo | Latency p50 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **Naive Frequency** | 71.0% | 44.6% (0.181) | 56.9% | 17.9% | 29.5% | 25.0% | 14.6% | 20.94 ms |
| **Rule-Based Heuristic** | 75.8% | 45.8% (0.187) | 64.6% | 64.1% | 43.8% | 39.8% | 52.4% | 20.68 ms |
| **brandxtract (Pure GBDT)** | 86.3% | 51.8% (0.170) | 79.2% | **76.9%** | 61.6% | 50.9% | **64.1%** | 26.12 ms |
| **brandxtract (GBDT + Prior, default)** | **87.9%** | **53.0%** (**0.164**) | **80.8%** | **76.9%** | **64.3%** | **51.9%** | **64.1%** | **25.86 ms** |

- **Pure GBDT vs GBDT + Prior**: `mode: "gbdt-pure"` uses 100% raw LightGBM tree probabilities. The default `GBDT + Prior` (`mode: "auto"` / `"gbdt"`) keeps **100% Pure GBDT** for `primary`/`secondary` accents and blends a small calibrated structural prior on `background`/`surface`/`text` (`72% GBDT + 28% prior`) and `heading font`/`logo` (`90% GBDT + 10% prior`) to counter light-mode class imbalance on sparse dark pages (+1.6 pts Theme/Background, +2.7 pts Text).
- **Total footprint**: **60.4 KB gzip** (**54.0 KB brotli**), **0 runtime dependencies** (`33.5 KB gzip` quantized `BXG1` weights).
- **Speed (single CPU core, Ryzen 3 3250U)**: **~2.9 ms median** on typical 18 KB HTML+CSS (~308 pages/sec); **25.9 ms median** on full real-world Tranco pages with up to 3 external stylesheets.
- **Bit-exact parity**: Python `bxg1.py` ↔ TypeScript `gbdt.ts` verified at **`maxRawDiff = 0`, `maxProbDiff = 0`**.

---

## Documentation

- [API Reference & Runtime Recipes](docs/api.md) — non-npm usage, `extractBrand`, `extractFeatures`, `fetchBrand`, Cloudflare Workers, Browser ESM.
- [Architecture & `BXG1` Binary Format](docs/architecture.md) — 2-pass CSS var resolver, OKLab clustering, 71 engineered features, float16 tree encoding, zero train/serve skew.
- [Training Story, Error Analysis & Benchmarks](docs/training-and-benchmarks.md) — full iteration log (169 → 910 sites), candidate recall ceilings, concrete failure analysis, and local / Colab reproduction steps.
- [Google Colab Notebook](training/brandxtract_colab.ipynb) — 1-click CPU training & export workflow.

---

## Local Commands

```bash
node packages/brandxtract/scripts/build.mjs       # build dist/ and print raw/gzip/brotli KB
node --test packages/brandxtract/test/*.test.ts   # run unit + BXG1 quantization tests
node packages/brandxtract/test/bench.mjs          # local median/p95 latency benchmark
node scripts/build-site.mjs                       # assemble static GitHub Pages bundle into _site/
node scripts/serve-demo.mjs                       # local playground + /__fetch proxy at http://127.0.0.1:4173
```

---

## Repo Structure

```text
brandxtract/
├── packages/brandxtract/   # zero-dep ESM + TypeScript library
├── docs/                   # markdown documentation (API, architecture, training story)
├── apps/site/              # Static playground, docs & benchmarks (served by apps/worker)
├── apps/worker/            # Cloudflare Worker (cf CLI) for brandextract.rekarta.com (ASSETS + /__fetch + /api/extract)
├── scripts/                # zero-dep static site builder & local /__fetch dev server
├── training/               # Tranco builder, Playwright oracle, Node feature bridge, LightGBM + BXG1 quantizer, Colab notebook
└── .github/workflows/      # CI checks
```

## Inspiration

Architecture inspired by [Webxtract](https://webxtract.taekim.dev/) by Tae Kim — bringing the same zero-dependency, streaming-parser + tiny quantized decision-tree approach from article extraction to brand design-token extraction.

## License

[MIT](LICENSE)
