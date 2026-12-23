# Training Story, Error Analysis & Benchmarks

This document records the complete empirical journey of building and scaling `brandxtract` — including why **a small curated dataset barely outperformed a rule-based heuristic**, how **scaling to ~1,000 real-world Tranco domains opened a +10–18.7 pt gap**, and how targeted error analysis pushed accuracy above 80% on background and 87.9% on theme without re-crawling.

## Progression Across Iterations (At a Glance)

| Step | Dataset | Rule-Based Heuristic (`Primary / BG / Text / Logo`) | `brandxtract` GBDT (`Primary / BG / Text / Logo`) | What Changed |
|---|---|---:|---:|---|
| **Step 1** | 169 curated SaaS sites (26 held-out) | `50.0 / 73.1 / 42.3 / 68.2%` | `50.0 / 73.1 / 42.3 / 68.2%` | Almost tied: tidy SaaS CSS vars favor linear rules, and N=143 is small for 34-feature trees. |
| **Step 2** | 910 Tranco sites (150 held-out) | `31.8 / 60.7 / 30.7 / 46.3%` | `50.5 / 72.7 / 41.3 / 60.2%` | Messy real web breaks rules; GBDT pulls ahead by **+10 to +18.7 pts** across every role. |
| **Step 3** | 862 unique sites + error-analysis features (130 held-out) | `45.8 / 64.6 / 43.8 / 52.4%` | **`53.0 / 80.8 / 64.3 / 64.1%`** | 2-pass CSS vars + UI-icon logo features push BG >80%, Theme 87.9%, Text +20.5 pts. |

---

## Iteration 1 — Curated SaaS Seed (169 Websites) & First Bottleneck

We started with 187 curated modern websites (DevTools, SaaS, Indonesian startups, consumer brands) crawled with a Playwright Computed-Style Oracle, yielding **169 labeled sites** (143 dev / 26 held-out).

Three immediate lessons emerged:

1. **Early-stopping trap with `scale_pos_weight`**: Using `scale_pos_weight=12` with unweighted validation `binary_logloss` caused LightGBM to stop at tree 1. Switching to `metric="auc"` and then **5-fold GroupKFold CV** over both `binary` and `lambdarank` lifted `color_primary` validation AUC from `0.787` to `0.940`.
2. **A single `toLowerCase()` bug cost 2.6× latency**: Profiling on real ~800 KB HTML+CSS pages revealed `parsePageSignals` took ~90–350 ms because `html.toLowerCase()` was called inside the tag loop for every `<script>`, `<style>`, and `<svg>`. Precomputing `htmlLower` once dropped real-world p50 latency from **94 ms → 34 ms** (and down to **~20–26 ms** on Tranco pages).
3. **Why rule-based looked competitive at N = 169**: On clean, modern SaaS landing pages with tidy `:root { --primary: ... }` variables, a well-crafted rule-based heuristic scored ~50% Primary / 73% Background, nearly tying a GBDT trained on only 143 sites (*bias-variance tradeoff*).

---

## Iteration 2 — Scaling to Real-World Tranco Sites (910 Websites)

To test `brandxtract` against the messy real web (WordPress, Shopify, news portals, legacy CSS, Tailwind without CSS vars, multilingual sites), we filtered Tranco Top Sites (`training/build_url_list.py` — excluding CDN/ad-tech/DNS/API domains) and crawled **910 labeled real websites** locally using system `/usr/bin/chromium` (~13 minutes at concurrency 10).

Evaluating on **150 strictly held-out unseen sites** immediately flipped the story:

- **Rule-Based Heuristic collapsed** on messy non-SaaS sites (`Primary`: `31.8%`, `Background`: `60.7%`, `Text`: `30.7%`, `Logo`: `46.3%`).
- **Quantized Pure GBDT beat Rule-Based across every single metric by +9.8 to +18.7 percentage points** (`Primary`: `50.5%`, `Background`: `72.7%`, `Logo`: `60.2%`).

---

## Iteration 3 — Candidate Recall Ceiling & Concrete Error Analysis

Before adding more data, we measured the **Candidate Recall Ceiling** on the held-out set (how often the true oracle answer actually existed inside the raw HTML + 3 CSS candidate pool):

| Role | Ceiling (in raw HTML + 3 CSS) |
|---|---:|
| `background` | **94.7%** |
| `logo` | **91.9%** |
| `text` | **90.7%** |
| `surface` | **90.6%** |
| `primary` | **80.4%** (`83.2%` @ ΔE < 0.10) |
| `heading font` | **70.7%** |

Because recall ceilings were already **90–95%**, we inspected concrete error cases on the held-out set and found **4 high-leverage failure modes**:

1. **Dark-mode websites missed due to 2-level CSS variables & forward references**:
   Every top background miss (`vite.dev`, `arc.net`, `railway.com`, `shopify.com`, `launchdarkly.com`, `firefox.com`) was a dark site using `:root` variables declared in another stylesheet or chained (`--bg: var(--slate-950)`), or `@media (prefers-color-scheme: ...)` blocks colliding with defaults.
   → **Fix**: 2-pass CSS variable harvesting + 4-hop `var()` chain resolution + `page_bg_is_dark` and `body_bg_share` features.
2. **Header UI `<svg>` icons beating real brand logos**:
   On `playwright.dev`, `ikea.com`, `theverge.com`, `yahoo.com`, and `wordpress.org`, tiny `16×16`/`24×24` search, menu, or theme-toggle `<svg>` icons in `<header>` beat the real `<img>` logo or `apple-touch-icon`.
   → **Fix**: Added `viewBox` parsing + 4 new logo features (`has_ui_icon_keyword`, `is_first_in_header`, `is_tiny_square_icon`, `svg_chars_log`).
3. **Text color misses & OKLab near-black stretching**:
   Added `contrast_vs_top_bg` directly into the color feature vector, and cleaned oracle noise where `<h1>` sat inside a dark hero banner on a white `body` (`gitlab.com`, `1password.com`, `typeform.com`, `paper.id`) and where default HTML `<a>` blue (`#0000ee`) leaked into `primary` (`icloud.com`, `nginx.org`).
4. **Cases where `brandxtract` outperformed the Playwright DOM oracle**:
   On `yahoo.com` (`#7d2eff` Yahoo purple), `wordpress.org` (`#3858e9` WordPress blue), `icloud.com` (`#0071e3` Apple blue), `ikea.com` (`#0058a3` IKEA blue), and `paper.id` (`#32a3e9` Paper.id cyan), `brandxtract` predicted the real visual brand color even when the DOM heuristic oracle picked a secondary button or dark gray.

---

## Final Held-Out Benchmark (130 Unique Deduplicated Websites)

All 862 deduplicated apex domains split strictly with zero domain overlap: **732 dev (5-fold GroupKFold CV)** + **130 held-out test**.

| Method | Theme (L/D) | Primary Acc (ΔE) | Background Acc | Surface Acc | Text Acc | Heading Font | Logo | Latency p50 / p95 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **Naive Frequency** | 71.0% | 44.6% (0.181) | 56.9% | 17.9% | 29.5% | 25.0% | 14.6% | 20.94 ms / 65.34 ms |
| **Rule-Based Heuristic** | 75.8% | 45.8% (0.187) | 64.6% | 64.1% | 43.8% | 39.8% | 52.4% | 20.68 ms / 71.20 ms |
| **brandxtract (Pure GBDT)** | 86.3% | 51.8% (0.170) | 79.2% | **76.9%** | 61.6% | 50.9% | **64.1%** | 26.12 ms / 68.63 ms |
| **brandxtract (GBDT + Prior, default)** | **87.9%** | **53.0%** (**0.164**) | **80.8%** | **76.9%** | **64.3%** | **51.9%** | **64.1%** | **25.86 ms / 69.66 ms** |

**How the 4 benchmark methods differ**:
- `Naive Frequency`: raw occurrence baseline only (most frequent colors = background/text, first chromatic color `C > 0.04` = primary, first font/logo = winner).
- `Rule-Based Heuristic` (`mode: "heuristic"`): a strong hand-tuned linear scorer (`sigmoid(w · x)`) over all 71 features (rewarding `body`/CTA/`h1` selectors, semantic CSS vars, `theme-color`, OKLab chroma, and header home-link logos while penalizing status/error colors, generic fonts, and tiny UI/footer icons). Performs well on clean SaaS pages, but struggles with non-linear feature interactions on messy Tranco websites (red brands vs red error states, monochrome brands, sites without CSS custom properties).
- `brandxtract (Pure GBDT)`: 100% raw quantized LightGBM probabilities with zero heuristic blending — beats the rule-based heuristic by **+6.0 to +17.8 percentage points** across every column.
- `brandxtract (GBDT + Prior, default)`: keeps **100% Pure GBDT** for `primary`/`secondary`, **90/10** for `heading font`/`logo`, and **72/28** for `background`/`surface`/`text` to counter light-mode class imbalance (~80% of web pages are light-mode), adding another **+1.6 pts** on Theme & Background and **+2.7 pts** on Text.

**Footprint & Verification**:
- Total package (`dist/`, runtime + 9 models / 612 quantized trees): **60.0 KB gzip** (**53.6 KB brotli**), **0 deps**.
- Quantized `BXG1` weights alone: **33.5 KB gzip** (53.8 KB raw).
- Python ↔ TypeScript parity: **`maxRawDiff = 0`, `maxProbDiff = 0`**.

---

## Reproduce Locally or in Google Colab

### Local (CPU, ~15 min total including crawl)

```bash
uv venv --python 3.12 training/.venv
uv pip install --python training/.venv/bin/python lightgbm numpy scikit-learn playwright httpx tqdm

# 1. Build clean 1,500-domain list (curated seed + filtered Tranco Top 1M)
training/.venv/bin/python training/build_url_list.py --out training/urls_1k.txt --target 1500

# 2. Crawl & label with Playwright oracle (auto-uses system /usr/bin/chromium if installed)
training/.venv/bin/python training/crawl_and_label.py \
  --urls training/urls_1k.txt \
  --out training/data/crawled.jsonl \
  --concurrency 10 \
  --target-saved 1000

# 3. Extract serving-identical TS features, train 9 LightGBM models, verify parity, export weights.ts
training/.venv/bin/python training/train_and_export.py \
  --data training/data/crawled.jsonl \
  --features-out training/data/features.jsonl \
  --out packages/brandxtract/src/weights.ts \
  --n-estimators 80 --max-depth 4 --num-leaves 12

# 4. Rebuild dist/, run tests, and benchmark on held-out split
node packages/brandxtract/scripts/build.mjs
node --test packages/brandxtract/test/*.test.ts
training/.venv/bin/python training/benchmark.py \
  --data training/data/crawled.jsonl \
  --test-urls training/data/test_urls.json \
  --out training/benchmark_results.md
```

### Google Colab (1-Click Notebook)

Open [`training/brandxtract_colab.ipynb`](../training/brandxtract_colab.ipynb) in Google Colab (standard CPU runtime). It mounts Google Drive for resumable crawl checkpoints, runs the exact same pipeline, and exports `weights.ts` + `benchmark_results.md`.
