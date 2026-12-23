# Architecture & `BXG1` Quantized Binary Format

`brandxtract` is inspired by [Webxtract](https://webxtract.taekim.dev/) (Tae Kim) and engineered around three constraints: **< 65 KB gzipped total footprint**, **zero runtime dependencies**, and **zero train/serve feature skew** across Node.js, Cloudflare Workers, and browsers.

---

## 1. End-to-End Inference Pipeline

```text
raw HTML + optional CSS stylesheets
   │
   ▼  Pass 1: CSS custom property harvester (--* across <style> & stylesheets)
      Multi-hop var(--a) → var(--b) resolution (up to 4 hops) + RGB/HSL bare channels
   │
   ▼  Pass 2: Single-pass streaming HTML/CSS/Tailwind/SVG/JSON-LD scanner
      Extracts typed raw hits (body bg, CTA bg, cards, headings, logo SVGs, icons, fonts, radii)
   │
   ▼  Perceptual OKLab Clustering & Feature Extraction
      37 color features · 14 font features · 20 logo features (fixed-length float vectors)
   │
   ▼  9 Quantized LightGBM Models ("BXG1" flat Uint8Array, zero-allocation traversal)
      color_background, color_surface, color_text, color_muted, color_primary, color_secondary,
      font_heading, font_body, logo
   │
   ▼  Perceptual Consistency Post-Processor
      WCAG 2.1 readability (>= 3.2:1 for text vs bg) + OKLab ΔE distinctness (surface, secondary)
   │
   ▼
BrandTokens + --ds-* CSS custom properties
```

---

## 2. Candidate Feature Engineering

### Color Candidates — 37 Features (`COLOR_FEATURE_NAMES`)

Colors are clustered in **OKLab** using tighter merge thresholds for neutrals (`ΔE < 0.008`) than chromatic colors (`ΔE < 0.024`) so subtle background-vs-surface pairs like `#ffffff` vs `#f8fafc` and `#020617` vs `#0f172a` remain distinct.

- **Perceptual OKLCH (8)**: `oklab_l`, `oklab_c`, `oklab_h_sin`, `oklab_h_cos`, `is_achromatic`, `is_near_white`, `is_near_black`, `is_pure_bw`.
- **Semantic Meta & CSS Custom Properties (8)**: `in_theme_color`, `var_brand_primary`, `var_secondary`, `var_bg`, `var_surface`, `var_text`, `var_muted`, `var_status_noise`.
- **DOM & Selector Context (11)**: `bg_body_html`, `text_body_html`, `bg_cta`, `text_cta`, `bg_header_nav`, `bg_card_surface`, `text_heading`, `svg_logo_fill`, `border_hits`, `total_bg_hits`, `total_text_hits`.
- **Page-Relative & Contrast Context (10)**: `total_hits`, `freq_rank_norm`, `cta_share`, `chroma_rel`, `contrast_vs_white`, `contrast_vs_black`, `delta_e_from_top_bg`, `contrast_vs_top_bg`, `body_bg_share`, `page_bg_is_dark`.

### Font Candidates — 14 Features (`FONT_FEATURE_NAMES`)

`from_google_fonts`, `from_font_face`, `from_css_var_heading`, `from_css_var_body`, `from_css_var_mono`, `on_heading_selector`, `on_body_selector`, `on_code_selector`, `is_generic`, `is_system_fallback`, `is_mono_name`, `first_in_stack_ratio`, `total_hits`, `order_norm`.

### Logo Candidates — 20 Features (`LOGO_FEATURE_NAMES`)

`is_inline_svg`, `is_img`, `is_apple_touch_icon`, `is_rel_icon`, `is_og_image`, `is_jsonld_logo`, `in_header_or_nav`, `inside_home_link`, `has_logo_keyword`, `in_footer`, `is_svg_url`, `is_ico_url`, `width_norm`, `height_norm`, `aspect_ratio_clamped`, `dom_pos_norm`, `has_ui_icon_keyword`, `is_first_in_header`, `is_tiny_square_icon`, `svg_chars_log`.

---

## 3. The `BXG1` Quantized Binary Format

Instead of shipping JSON decision trees (hundreds of KB + slow JSON parse + GC pressure), LightGBM trees are compiled into a flat little-endian binary stream embedded as base64 in `packages/brandxtract/src/weights.ts`:

```text
File Header:
  [0..3]  "BXG1" magic (4 bytes)
  [4]     numModels (u8)

Repeated `numModels` times:
  nameLen (u8) + name (ASCII bytes)
  baseScore (f32 LE)
  numFeatures (u8)
  numTrees (u16 LE)
  treesByteLen (u32 LE)
  `numTrees` trees, each prefixed by treeByteLen (u16 LE)

Pre-order Tree Node Encoding:
  Internal node (5 bytes):
    [0]     featureIndex (u8, 0..254)
    [1..2]  threshold    (IEEE-754 float16 LE)
    [3..4]  rightOffset  (u16 LE, byte offset from start of this tree)
    (left child is ALWAYS immediately adjacent at pos + 5!)

  Leaf node (3 bytes):
    [0]     0xFF sentinel (u8)
    [1..2]  leafValue     (IEEE-754 float16 LE)
```

### Why Pre-Order + IEEE-754 float16?

- **Tiny size**: 612 depth-4 trees across all 9 models take **53.8 KB raw / 33.5 KB gzip**.
- **Zero-allocation traversal**: Evaluating one tree of depth 4 is 4 byte reads + 4 float comparisons directly on a `Uint8Array`.
- **Bit-exact Python ↔ TypeScript parity**: `training/bxg1.py` and `packages/brandxtract/src/gbdt.ts` share the exact IEEE-754 binary16 encoding. Every export runs `extract_features_cli.mjs verify-parity`, verifying **`maxRawDiff = 0.000000` and `maxProbDiff = 0.000000`**.

---

## 4. Zero Train/Serve Skew

A common pitfall in edge ML is writing a parser in Python for training and re-implementing it in TypeScript for serving — tiny regex differences silently ruin accuracy.

In `brandxtract`, **Python never parses HTML or CSS for features**. During training, `training/train_and_export.py` pipes crawled JSONL records directly into `node training/extract_features_cli.mjs extract`, which executes the exact `packages/brandxtract/src/features.ts` code shipped to browsers and Cloudflare Workers.

---

## 5. Pure GBDT vs GBDT + Prior (Default)

Because roughly 80% of real websites in Tranco are light-mode, a pure GBDT trained on ~730 sites can occasionally over-weight `is_near_white` on sparse dark pages that lack heavy CSS. `brandxtract` exposes both modes cleanly:

- **`mode: "gbdt-pure"`**: 100% raw quantized LightGBM probabilities (`sigmoid(raw)`) for every role.
- **`mode: "gbdt"` / `"auto"` (default)**:
  - `color_primary`, `color_secondary`: **100% Pure GBDT** (zero heuristic blend)
  - `font_heading`, `logo`: **90% GBDT + 10% structural prior**
  - `color_background`, `color_surface`, `color_text`, `color_muted`: **72% GBDT + 28% structural prior**
  - `font_body`: **65% GBDT + 35% structural prior**
- **`mode: "heuristic"`**: a hand-tuned linear weighted scorer (`sigmoid(w · x)`) over the exact same 71 features + WCAG/OKLab post-processing:
  - *Primary*: rewards `var_brand_primary`, `<meta theme-color>`, CTA backgrounds, logo SVG fills, and OKLab chroma; penalizes neutral, `body` background, and status/error colors.
  - *Background / Surface / Text*: rewards explicit `html`/`body`/`.card`/`h1` selectors, semantic CSS vars, and OKLab contrast; penalizes conflicting roles (e.g., `text_body_html` on background).
  - *Fonts & Logo*: rewards Google Fonts / `@font-face`, `<header><a href="/">`, first-in-header position, and JSON-LD; penalizes generic/system fonts, tiny square UI icons (search/menu/social), and footer icons.
  - Serves as a strong non-ML benchmark baseline (much stronger than naive frequency), zero-weight fallback, and lightweight structural prior for `GBDT + Prior`.
