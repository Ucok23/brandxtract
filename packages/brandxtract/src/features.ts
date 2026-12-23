// Deterministic feature extraction shared 1:1 between TypeScript runtime and Python LightGBM training.
// Zero train/serve skew: training calls this exact module via Node CLI.

import {
  contrastRatio,
  oklabDeltaE,
  rgbToHex,
  rgbToOklab,
  rgbToOklch,
  type OKLab,
} from "./color.ts";
import { parsePageSignals, type RawColorHit } from "./html-css.ts";
import type {
  ColorFeatureRow,
  ExtractOptions,
  ExtractedFeatureSet,
  FontFeatureRow,
  LogoFeatureRow,
} from "./types.ts";

export const COLOR_FEATURE_NAMES = [
  "oklab_l",
  "oklab_c",
  "oklab_h_sin",
  "oklab_h_cos",
  "is_achromatic",
  "is_near_white",
  "is_near_black",
  "is_pure_bw",
  "in_theme_color",
  "var_brand_primary",
  "var_secondary",
  "var_bg",
  "var_surface",
  "var_text",
  "var_muted",
  "var_status_noise",
  "bg_body_html",
  "text_body_html",
  "bg_cta",
  "text_cta",
  "bg_header_nav",
  "bg_card_surface",
  "text_heading",
  "svg_logo_fill",
  "border_hits",
  "total_bg_hits",
  "total_text_hits",
  "total_hits",
  "freq_rank_norm",
  "cta_share",
  "chroma_rel",
  "contrast_vs_white",
  "contrast_vs_black",
  "delta_e_from_top_bg",
  "contrast_vs_top_bg",
  "body_bg_share",
  "page_bg_is_dark",
] as const;

export const FONT_FEATURE_NAMES = [
  "from_google_fonts",
  "from_font_face",
  "from_css_var_heading",
  "from_css_var_body",
  "from_css_var_mono",
  "on_heading_selector",
  "on_body_selector",
  "on_code_selector",
  "is_generic",
  "is_system_fallback",
  "is_mono_name",
  "first_in_stack_ratio",
  "total_hits",
  "order_norm",
] as const;

export const LOGO_FEATURE_NAMES = [
  "is_inline_svg",
  "is_img",
  "is_apple_touch_icon",
  "is_rel_icon",
  "is_og_image",
  "is_jsonld_logo",
  "in_header_or_nav",
  "inside_home_link",
  "has_logo_keyword",
  "in_footer",
  "is_svg_url",
  "is_ico_url",
  "width_norm",
  "height_norm",
  "aspect_ratio_clamped",
  "dom_pos_norm",
  "has_ui_icon_keyword",
  "is_first_in_header",
  "is_tiny_square_icon",
  "svg_chars_log",
] as const;

const GENERIC_FONTS = new Set([
  "sans-serif",
  "serif",
  "monospace",
  "cursive",
  "fantasy",
  "system-ui",
  "ui-sans-serif",
  "ui-serif",
  "ui-monospace",
  "ui-rounded",
  "emoji",
  "math",
  "fangsong",
]);

const SYSTEM_FONTS = new Set([
  "-apple-system",
  "blinkmacsystemfont",
  "segoe ui",
  "arial",
  "helvetica",
  "helvetica neue",
  "times new roman",
  "times",
  "georgia",
  "courier new",
  "courier",
  "verdana",
  "tahoma",
  "liberation sans",
  "noto color emoji",
  "apple color emoji",
  "segoe ui emoji",
  "segoe ui symbol",
]);

interface ColorCluster {
  hex: string;
  rgb: [number, number, number];
  lab: OKLab;
  lch: [number, number, number];
  maxHitWeight: number;
  counts: Record<RawColorHit["role"], number>;
  totalWeight: number;
}

function emptyCounts(): Record<RawColorHit["role"], number> {
  return {
    "theme-color": 0,
    "var-primary": 0,
    "var-secondary": 0,
    "var-bg": 0,
    "var-surface": 0,
    "var-text": 0,
    "var-muted": 0,
    "var-status": 0,
    "bg-body": 0,
    "text-body": 0,
    "bg-cta": 0,
    "text-cta": 0,
    "bg-header": 0,
    "bg-surface": 0,
    "text-heading": 0,
    "svg-logo": 0,
    border: 0,
    "bg-other": 0,
    "text-other": 0,
  };
}

// Perceptual clustering in OKLab. Use a tighter threshold for achromatic neutrals so subtle
// surface vs background steps (#ffffff vs #f8fafc, #020617 vs #0f172a) remain distinct.
function clusterColors(hits: RawColorHit[]): ColorCluster[] {
  const clusters: ColorCluster[] = [];

  for (const h of hits) {
    const lab = rgbToOklab(h.color.r, h.color.g, h.color.b);
    const isNeutral = Math.hypot(lab.a, lab.b) < 0.03;
    const mergeLimit = isNeutral ? 0.008 : 0.024;
    let target: ColorCluster | null = null;
    let bestDist = mergeLimit;

    for (const c of clusters) {
      const d = oklabDeltaE(c.lab, lab);
      if (d < bestDist) {
        bestDist = d;
        target = c;
      }
    }

    if (!target) {
      const lch = rgbToOklch(h.color.r, h.color.g, h.color.b);
      target = {
        hex: h.color.hex,
        rgb: [h.color.r, h.color.g, h.color.b],
        lab,
        lch: [lch.L, lch.C, lch.H],
        maxHitWeight: h.weight,
        counts: emptyCounts(),
        totalWeight: 0,
      };
      clusters.push(target);
    } else if (h.weight > target.maxHitWeight) {
      // Keep the highest-signal exact hex (e.g., CSS var / theme-color / body bg) as representative.
      const lch = rgbToOklch(h.color.r, h.color.g, h.color.b);
      target.hex = h.color.hex;
      target.rgb = [h.color.r, h.color.g, h.color.b];
      target.lab = lab;
      target.lch = [lch.L, lch.C, lch.H];
      target.maxHitWeight = h.weight;
    }

    target.counts[h.role] += h.weight;
    target.totalWeight += h.weight;
  }

  // Cap at top 120 candidates by total weight for bounded O(1) inference latency.
  clusters.sort((a, b) => b.totalWeight - a.totalWeight);
  return clusters.slice(0, 120);
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

export function extractFeatures(html: string, opts: ExtractOptions = {}): ExtractedFeatureSet {
  const parsed = parsePageSignals(html, opts);

  // ---- 1. Color Features ----
  const clusters = clusterColors(parsed.colorHits);
  let maxChroma = 1e-6;
  let totalCta = 1e-6;
  let totalBodyBg = 1e-6;
  let topBgCluster: ColorCluster | null = null;
  let topBgScore = -1;

  for (const c of clusters) {
    if (c.lch[1] > maxChroma) maxChroma = c.lch[1];
    totalCta += c.counts["bg-cta"];
    totalBodyBg += c.counts["bg-body"];
    const bgProxy = c.counts["bg-body"] * 4 + c.counts["var-bg"] * 3 + c.counts["bg-other"] * 0.4;
    if (bgProxy > topBgScore) {
      topBgScore = bgProxy;
      topBgCluster = c;
    }
  }
  const topBgLab = topBgCluster?.lab ?? rgbToOklab(255, 255, 255);
  const topBgRgb: [number, number, number] = topBgCluster?.rgb ?? [255, 255, 255];
  const pageBgIsDark = topBgLab.L < 0.45 ? 1 : 0;
  const nColors = Math.max(1, clusters.length - 1);

  const colors: ColorFeatureRow[] = clusters.map((c, idx) => {
    const [L, C, H] = c.lch;
    const isAchromatic = C < 0.025 ? 1 : 0;
    const isNearWhite = L > 0.94 && C < 0.035 ? 1 : 0;
    const isNearBlack = L < 0.17 && C < 0.035 ? 1 : 0;
    const isPureBw = c.hex === "#ffffff" || c.hex === "#000000" ? 1 : 0;
    const totalBg =
      c.counts["bg-body"] +
      c.counts["bg-cta"] +
      c.counts["bg-header"] +
      c.counts["bg-surface"] +
      c.counts["bg-other"];
    const totalText = c.counts["text-body"] + c.counts["text-heading"] + c.counts["text-cta"] + c.counts["text-other"];

    const features = [
      round4(L),
      round4(C),
      round4(Math.sin(H)),
      round4(Math.cos(H)),
      isAchromatic,
      isNearWhite,
      isNearBlack,
      isPureBw,
      c.counts["theme-color"] > 0 ? 1 : 0,
      round4(Math.log1p(c.counts["var-primary"])),
      round4(Math.log1p(c.counts["var-secondary"])),
      round4(Math.log1p(c.counts["var-bg"])),
      round4(Math.log1p(c.counts["var-surface"])),
      round4(Math.log1p(c.counts["var-text"])),
      round4(Math.log1p(c.counts["var-muted"])),
      round4(Math.log1p(c.counts["var-status"])),
      round4(Math.log1p(c.counts["bg-body"])),
      round4(Math.log1p(c.counts["text-body"])),
      round4(Math.log1p(c.counts["bg-cta"])),
      round4(Math.log1p(c.counts["text-cta"])),
      round4(Math.log1p(c.counts["bg-header"])),
      round4(Math.log1p(c.counts["bg-surface"])),
      round4(Math.log1p(c.counts["text-heading"])),
      round4(Math.log1p(c.counts["svg-logo"])),
      round4(Math.log1p(c.counts.border)),
      round4(Math.log1p(totalBg)),
      round4(Math.log1p(totalText)),
      round4(Math.log1p(c.totalWeight)),
      round4(idx / nColors),
      round4(c.counts["bg-cta"] / totalCta),
      round4(C / maxChroma),
      round4(contrastRatio(c.rgb, [255, 255, 255]) / 21),
      round4(contrastRatio(c.rgb, [0, 0, 0]) / 21),
      round4(oklabDeltaE(c.lab, topBgLab)),
      round4(contrastRatio(c.rgb, topBgRgb) / 21),
      round4(c.counts["bg-body"] / totalBodyBg),
      pageBgIsDark,
    ];

    return {
      hex: rgbToHex(c.rgb[0], c.rgb[1], c.rgb[2]),
      rgb: c.rgb,
      oklch: [round4(L), round4(C), round4((H * 180) / Math.PI)],
      features,
    };
  });

  // ---- 2. Font Features ----
  const fontMap = new Map<
    string,
    {
      family: string;
      source: FontFeatureRow["source"];
      google: number;
      fontFace: number;
      varH: number;
      varB: number;
      varM: number;
      selH: number;
      selB: number;
      selC: number;
      firstCount: number;
      total: number;
      firstOrder: number;
    }
  >();

  let maxOrder = 1;
  for (const h of parsed.fontHits) {
    if (h.order > maxOrder) maxOrder = h.order;
    const key = h.family.toLowerCase();
    let rec = fontMap.get(key);
    if (!rec) {
      rec = {
        family: h.family,
        source: h.source,
        google: 0,
        fontFace: 0,
        varH: 0,
        varB: 0,
        varM: 0,
        selH: 0,
        selB: 0,
        selC: 0,
        firstCount: 0,
        total: 0,
        firstOrder: h.order,
      };
      fontMap.set(key, rec);
    }
    if (h.source === "google-fonts") rec.source = "google-fonts";
    else if (h.source === "font-face" && rec.source !== "google-fonts") rec.source = "font-face";
    if (h.context === "google") rec.google++;
    if (h.context === "font-face") rec.fontFace++;
    if (h.context === "var-heading") rec.varH++;
    if (h.context === "var-body") rec.varB++;
    if (h.context === "var-mono") rec.varM++;
    if (h.context === "heading") rec.selH++;
    if (h.context === "body") rec.selB++;
    if (h.context === "code") rec.selC++;
    if (h.firstInStack) rec.firstCount++;
    rec.total++;
  }

  const fonts: FontFeatureRow[] = [...fontMap.values()]
    .sort((a, b) => b.total - a.total)
    .slice(0, 40)
    .map((f) => {
      const lower = f.family.toLowerCase();
      const isGeneric = GENERIC_FONTS.has(lower) ? 1 : 0;
      const isSystem = SYSTEM_FONTS.has(lower) ? 1 : 0;
      const isMono = /mono|code|fira|jetbrains|courier|consolas|menlo|source code|ibm plex mono/i.test(lower) ? 1 : 0;
      return {
        family: f.family,
        source: f.source,
        features: [
          f.google > 0 ? 1 : 0,
          f.fontFace > 0 ? 1 : 0,
          f.varH > 0 ? 1 : 0,
          f.varB > 0 ? 1 : 0,
          f.varM > 0 ? 1 : 0,
          round4(Math.log1p(f.selH)),
          round4(Math.log1p(f.selB)),
          round4(Math.log1p(f.selC)),
          isGeneric,
          isSystem,
          isMono,
          round4(f.firstCount / Math.max(1, f.total)),
          round4(Math.log1p(f.total)),
          round4(f.firstOrder / maxOrder),
        ],
      };
    });

  // ---- 3. Logo Features ----
  const seenLogos = new Set<string>();
  const logos: LogoFeatureRow[] = [];
  for (const l of parsed.logoCandidates) {
    const key = l.url ?? (l.svg ? l.svg.slice(0, 120) : "");
    if (!key || seenLogos.has(key)) continue;
    seenLogos.add(key);
    const urlLower = (l.url ?? "").toLowerCase();
    const isSvgUrl = urlLower.includes(".svg") || urlLower.startsWith("data:image/svg+xml") ? 1 : 0;
    const isIcoUrl = urlLower.includes(".ico") ? 1 : 0;
    const wNorm = l.width > 0 ? Math.min(l.width, 512) / 512 : 0;
    const hNorm = l.height > 0 ? Math.min(l.height, 512) / 512 : 0;
    const ar = l.width > 0 && l.height > 0 ? Math.min(l.width / l.height, 6) / 6 : 0;
    const isTinySquare =
      l.width > 0 && l.height > 0 && l.width <= 26 && l.height <= 26 && Math.abs(l.width - l.height) <= 4 ? 1 : 0;
    logos.push({
      url: l.url,
      svg: l.svg,
      kind: l.kind,
      features: [
        l.kind === "inline-svg" ? 1 : 0,
        l.kind === "img" ? 1 : 0,
        l.kind === "apple-touch-icon" ? 1 : 0,
        l.kind === "icon" ? 1 : 0,
        l.kind === "og-image" ? 1 : 0,
        l.kind === "jsonld" ? 1 : 0,
        l.inHeaderOrNav ? 1 : 0,
        l.insideHomeLink ? 1 : 0,
        l.hasLogoKeyword ? 1 : 0,
        l.inFooter ? 1 : 0,
        isSvgUrl,
        isIcoUrl,
        round4(wNorm),
        round4(hNorm),
        round4(ar),
        round4(l.domPosNorm),
        l.hasUiIconKeyword ? 1 : 0,
        l.isFirstInHeader ? 1 : 0,
        isTinySquare,
        round4(Math.log1p(l.svgChars) / 10),
      ],
    });
    if (logos.length >= 40) break;
  }

  // Median border-radius from CTA/card candidates
  let radius: number | null = null;
  if (parsed.radii.length > 0) {
    const sorted = [...parsed.radii].sort((a, b) => a - b);
    radius = sorted[Math.floor(sorted.length / 2)];
  }

  return {
    colorFeatureNames: COLOR_FEATURE_NAMES,
    fontFeatureNames: FONT_FEATURE_NAMES,
    logoFeatureNames: LOGO_FEATURE_NAMES,
    colors,
    fonts,
    logos,
    radius,
    meta: {
      name: parsed.name,
      tagline: parsed.tagline,
    },
  };
}
