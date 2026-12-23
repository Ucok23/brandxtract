# API Reference

`brandxtract` is not published to npm yet. Build it locally with `node packages/brandxtract/scripts/build.mjs` (zero dependencies, 60.4 KB gzip), vendor `packages/brandxtract/dist/`, link it via `"file:../brandxtract/packages/brandxtract"`, or import `./dist/index.js` directly in browsers/Deno.

`brandxtract` exposes a zero-network core entry point (`dist/index.js`) and an optional network helper (`dist/fetch.js`).

---

## Core API (`dist/index.js`)

### `extractBrand(html, options?)`

Extracts normalized brand design tokens from raw HTML and optional external CSS stylesheets.

```ts
import { extractBrand } from "./packages/brandxtract/dist/index.js";

const brand = extractBrand(html, {
  url: "https://stripe.com",       // optional: resolves relative logo URLs (never fetched)
  stylesheets: [mainCss, themeCss], // optional: external CSS strings if already fetched
  mode: "auto",                     // "auto" | "gbdt" | "gbdt-pure" | "heuristic"
});
```

#### Options (`ExtractOptions`)

| Field | Type | Default | Description |
|---|---|---|---|
| `url` | `string` | `undefined` | Base URL used only to resolve relative logo/icon `href`/`src` paths. Never fetched. |
| `stylesheets` | `string[]` | `[]` | Optional raw CSS strings fetched externally alongside the HTML. |
| `mode` | `"auto" \| "gbdt" \| "gbdt-pure" \| "heuristic"` | `"auto"` | `"auto"` / `"gbdt"` uses the quantized GBDT + calibrated prior; `"gbdt-pure"` uses raw LightGBM probabilities only; `"heuristic"` uses the rule-based scorer. |

#### Return Value (`BrandTokens`)

```ts
interface BrandTokens {
  colors: {
    primary: ColorCandidate | null;
    secondary: ColorCandidate | null;
    background: ColorCandidate | null;
    surface: ColorCandidate | null;
    text: ColorCandidate | null;
    mutedText: ColorCandidate | null;
  };
  theme: "light" | "dark";
  fonts: {
    heading: FontCandidate | null;
    body: FontCandidate | null;
    mono: FontCandidate | null;
  };
  logo: LogoCandidate | null;
  radius: number | null;
  cssVars: Record<string, string>;
  meta: {
    name: string | null;
    tagline: string | null;
    engine: "gbdt" | "heuristic";
    latencyMs: number;
    candidateCounts: { colors: number; fonts: number; logos: number };
  };
}
```

#### Generated `cssVars`

Ready to inject directly into `:root` or Rekarta `--ds-*` templates:

```css
:root {
  --ds-color-primary: #4f46e5;
  --ds-color-secondary: #06b6d4;
  --ds-color-bg: #ffffff;
  --ds-color-surface: #f8fafc;
  --ds-color-text: #0f172a;
  --ds-color-muted: #64748b;
  --ds-font-heading: Plus Jakarta Sans;
  --ds-font-body: Inter;
  --ds-radius: 12px;
}
```

---

### `extractFeatures(html, options?)`

Returns the exact deterministic candidate feature matrices (`37` color features, `14` font features, `20` logo features) used internally by the GBDT inference engine and the Python LightGBM training bridge.

```ts
import { extractFeatures, COLOR_FEATURE_NAMES } from "./packages/brandxtract/dist/index.js";

const feats = extractFeatures(html, { url: "https://example.com" });
console.log(COLOR_FEATURE_NAMES.length); // 37
console.log(feats.colors[0]);            // { hex, rgb, oklch, features: number[] }
```

---

### Low-Level Utilities

`brandxtract` also exports its perceptual color & `BXG1` primitives:

- `parseCssColor(raw: string)` — parses `#hex`, `rgb/rgba`, `hsl/hsla`, `oklch`, and named CSS colors.
- `lookupTailwindColor(token: string)` — resolves Tailwind v3/v4 utility tokens (`indigo-600`, `slate-950/90`, `[#ff5a1f]`).
- `rgbToOklab`, `rgbToOklch`, `oklabDeltaE`, `contrastRatio` — OKLab perceptual color space & WCAG 2.1 contrast ratio.
- `decodeModelBundle`, `encodeModelBundle`, `predictRaw`, `predictProb`, `setCustomModelBundle` — load or test custom `BXG1` GBDT bundles.

---

## Optional Network Helper (`dist/fetch.js`)

Fetches a URL plus up to `maxStylesheets` linked `<link rel="stylesheet">` files with strict timeouts and byte caps (`1.5 MB` HTML, `512 KB` per stylesheet), then calls `extractBrand`.

```ts
import { fetchBrand } from "./packages/brandxtract/dist/fetch.js";

const brand = await fetchBrand("https://linear.app", {
  maxStylesheets: 3,
  timeoutMs: 8000,
});
```

---

## Runtime Recipes

### Cloudflare Workers

`brandxtract` has zero Node.js built-in dependencies and zero `eval` / `new Function` calls, so it runs directly in `workerd`:

```ts
import { extractBrand } from "./vendor/brandxtract/index.js";

export default {
  async fetch(req: Request): Promise<Response> {
    const html = await req.text();
    const url = new URL(req.url).searchParams.get("url") ?? undefined;
    return Response.json(extractBrand(html, { url }));
  },
};
```

### Browser (Native ES Modules)

```html
<script type="module">
  import { extractBrand } from "./dist/index.js";
  const brand = extractBrand(document.documentElement.outerHTML, { url: location.href });
  console.log(brand.cssVars);
</script>
```
