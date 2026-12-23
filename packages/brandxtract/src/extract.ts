// Core brand token extraction combining quantized GBDT inference (when weights are present)
// with a strong calibrated heuristic fallback and perceptual role post-processing.

import { contrastRatio, oklabDeltaE, rgbToOklab } from "./color.ts";
import { extractFeatures } from "./features.ts";
import { base64ToBytes, decodeModelBundle, predictProb, sigmoid, type QuantizedModel } from "./gbdt.ts";
import type {
  BrandTokens,
  ColorCandidate,
  ColorFeatureRow,
  ExtractOptions,
  FontCandidate,
  FontFeatureRow,
  LogoCandidate,
  LogoFeatureRow,
} from "./types.ts";
import { WEIGHTS_B64 } from "./weights.ts";

let cachedModels: Map<string, QuantizedModel> | null = null;

function getModels(): Map<string, QuantizedModel> {
  if (!cachedModels) {
    cachedModels = WEIGHTS_B64 ? decodeModelBundle(base64ToBytes(WEIGHTS_B64)) : new Map();
  }
  return cachedModels;
}

/** Allows tests or custom runtimes to inject a decoded model bundle directly. */
export function setCustomModelBundle(bundle: Map<string, QuantizedModel> | null): void {
  cachedModels = bundle;
}

// Feature index constants matching COLOR_FEATURE_NAMES in features.ts
const CF = {
  L: 0,
  C: 1,
  ACHROMATIC: 4,
  NEAR_WHITE: 5,
  NEAR_BLACK: 6,
  PURE_BW: 7,
  THEME_COLOR: 8,
  VAR_PRIMARY: 9,
  VAR_SECONDARY: 10,
  VAR_BG: 11,
  VAR_SURFACE: 12,
  VAR_TEXT: 13,
  VAR_MUTED: 14,
  VAR_STATUS: 15,
  BG_BODY: 16,
  TEXT_BODY: 17,
  BG_CTA: 18,
  TEXT_CTA: 19,
  BG_HEADER: 20,
  BG_SURFACE: 21,
  TEXT_HEADING: 22,
  SVG_LOGO: 23,
  BORDER: 24,
  TOTAL_BG: 25,
  TOTAL_TEXT: 26,
  TOTAL_HITS: 27,
  FREQ_RANK: 28,
  CTA_SHARE: 29,
  CHROMA_REL: 30,
  CONTRAST_WHITE: 31,
  CONTRAST_BLACK: 32,
  DELTA_E_BG: 33,
} as const;

const FF = {
  GOOGLE: 0,
  FONT_FACE: 1,
  VAR_HEADING: 2,
  VAR_BODY: 3,
  VAR_MONO: 4,
  SEL_HEADING: 5,
  SEL_BODY: 6,
  SEL_CODE: 7,
  IS_GENERIC: 8,
  IS_SYSTEM: 9,
  IS_MONO: 10,
  FIRST_RATIO: 11,
  TOTAL_HITS: 12,
  ORDER_NORM: 13,
} as const;

const LF = {
  INLINE_SVG: 0,
  IMG: 1,
  APPLE_ICON: 2,
  REL_ICON: 3,
  OG_IMAGE: 4,
  JSONLD: 5,
  IN_HEADER: 6,
  IN_HOME_LINK: 7,
  HAS_KW: 8,
  IN_FOOTER: 9,
  IS_SVG_URL: 10,
  IS_ICO_URL: 11,
  W_NORM: 12,
  H_NORM: 13,
  DOM_POS: 15,
  HAS_UI_ICON_KW: 16,
  FIRST_IN_HEADER: 17,
  TINY_SQUARE: 18,
  SVG_CHARS: 19,
} as const;

// ---- Calibrated Heuristic Scorers (also used as Rule-Based baseline in benchmarks) ----

export function scoreColorHeuristic(f: readonly number[], role: string): number {
  switch (role) {
    case "color_background":
      return sigmoid(
        -2.2 +
          f[CF.BG_BODY] * 2.8 +
          f[CF.VAR_BG] * 2.8 +
          f[CF.NEAR_WHITE] * 1.3 +
          f[CF.NEAR_BLACK] * 1.1 +
          f[CF.ACHROMATIC] * 0.6 +
          f[CF.TOTAL_BG] * 0.45 -
          f[CF.TEXT_BODY] * 2.2 -
          f[CF.BG_CTA] * 1.1 -
          f[CF.VAR_PRIMARY] * 1.8 -
          f[CF.VAR_STATUS] * 1.5 -
          f[CF.C] * 4.5,
      );
    case "color_surface":
      return sigmoid(
        -2.4 +
          f[CF.VAR_SURFACE] * 3.0 +
          f[CF.BG_SURFACE] * 2.1 +
          f[CF.BG_HEADER] * 0.8 +
          f[CF.ACHROMATIC] * 0.9 +
          f[CF.TOTAL_BG] * 0.35 -
          f[CF.BG_BODY] * 1.2 -
          f[CF.VAR_PRIMARY] * 1.6 -
          f[CF.C] * 4.0,
      );
    case "color_text":
      return sigmoid(
        -2.3 +
          f[CF.TEXT_BODY] * 2.6 +
          f[CF.VAR_TEXT] * 2.8 +
          f[CF.TEXT_HEADING] * 1.8 +
          f[CF.TOTAL_TEXT] * 0.7 +
          f[CF.ACHROMATIC] * 0.8 +
          f[CF.DELTA_E_BG] * 2.2 -
          f[CF.VAR_MUTED] * 1.4 -
          f[CF.BG_BODY] * 2.0 -
          f[CF.BG_CTA] * 1.2 -
          f[CF.C] * 3.5,
      );
    case "color_muted":
      return sigmoid(
        -2.6 +
          f[CF.VAR_MUTED] * 3.2 +
          f[CF.TOTAL_TEXT] * 0.6 +
          f[CF.BORDER] * 0.45 +
          f[CF.ACHROMATIC] * 1.1 -
          f[CF.PURE_BW] * 1.8 -
          f[CF.NEAR_WHITE] * 0.9 -
          f[CF.NEAR_BLACK] * 0.9 -
          f[CF.C] * 4.0,
      );
    case "color_primary":
      return sigmoid(
        -2.5 +
          f[CF.VAR_PRIMARY] * 2.7 +
          f[CF.THEME_COLOR] * 2.0 +
          f[CF.BG_CTA] * 2.2 +
          f[CF.CTA_SHARE] * 1.8 +
          f[CF.SVG_LOGO] * 1.6 +
          f[CF.CHROMA_REL] * 1.5 +
          f[CF.C] * 4.5 +
          f[CF.DELTA_E_BG] * 0.9 -
          f[CF.ACHROMATIC] * 2.0 -
          f[CF.NEAR_WHITE] * 2.5 -
          f[CF.NEAR_BLACK] * 1.6 -
          f[CF.BG_BODY] * 1.8 -
          f[CF.VAR_STATUS] * 1.8,
      );
    case "color_secondary":
      return sigmoid(
        -2.7 +
          f[CF.VAR_SECONDARY] * 3.0 +
          f[CF.SVG_LOGO] * 1.2 +
          f[CF.BG_CTA] * 1.0 +
          f[CF.CHROMA_REL] * 1.2 +
          f[CF.C] * 3.5 +
          f[CF.TOTAL_HITS] * 0.3 -
          f[CF.ACHROMATIC] * 1.6 -
          f[CF.NEAR_WHITE] * 2.0 -
          f[CF.BG_BODY] * 1.6 -
          f[CF.VAR_STATUS] * 1.8,
      );
    default:
      return 0;
  }
}

export function scoreFontHeuristic(f: readonly number[], role: "font_heading" | "font_body"): number {
  const genericPenalty = f[FF.IS_GENERIC] * 4.5 + f[FF.IS_SYSTEM] * 2.0 + f[FF.IS_MONO] * 3.0;
  if (role === "font_heading") {
    return sigmoid(
      -1.6 +
        f[FF.VAR_HEADING] * 3.2 +
        f[FF.SEL_HEADING] * 2.5 +
        f[FF.GOOGLE] * 1.2 +
        f[FF.FONT_FACE] * 1.0 +
        f[FF.FIRST_RATIO] * 1.2 +
        f[FF.TOTAL_HITS] * 0.4 -
        genericPenalty,
    );
  }
  return sigmoid(
    -1.6 +
      f[FF.VAR_BODY] * 3.2 +
      f[FF.SEL_BODY] * 2.5 +
      f[FF.GOOGLE] * 1.0 +
      f[FF.FONT_FACE] * 0.9 +
      f[FF.FIRST_RATIO] * 1.3 +
      f[FF.TOTAL_HITS] * 0.55 -
      genericPenalty,
  );
}

export function scoreLogoHeuristic(f: readonly number[]): number {
  return sigmoid(
    -2.2 +
      f[LF.IN_HEADER] * 1.8 +
      f[LF.FIRST_IN_HEADER] * 1.6 +
      f[LF.IN_HOME_LINK] * 2.4 +
      f[LF.HAS_KW] * 2.2 +
      f[LF.INLINE_SVG] * 0.8 +
      f[LF.IMG] * 1.1 +
      f[LF.JSONLD] * 1.9 +
      f[LF.APPLE_ICON] * 1.4 +
      f[LF.REL_ICON] * 0.9 +
      f[LF.IS_SVG_URL] * 0.9 -
      f[LF.HAS_UI_ICON_KW] * 3.5 -
      f[LF.TINY_SQUARE] * 2.2 -
      f[LF.OG_IMAGE] * 0.8 -
      f[LF.IN_FOOTER] * 1.6 -
      f[LF.IS_ICO_URL] * 0.5 -
      f[LF.DOM_POS] * 1.2,
  );
}

function toColorCandidate(row: ColorFeatureRow, confidence: number): ColorCandidate {
  return {
    hex: row.hex,
    rgb: row.rgb,
    oklch: row.oklch,
    confidence: Math.round(confidence * 1000) / 1000,
  };
}

function toFontCandidate(row: FontFeatureRow, confidence: number): FontCandidate {
  return {
    family: row.family,
    source: row.source,
    confidence: Math.round(confidence * 1000) / 1000,
  };
}

function toLogoCandidate(row: LogoFeatureRow, confidence: number): LogoCandidate {
  return {
    url: row.url,
    svg: row.svg,
    kind: row.kind,
    confidence: Math.round(confidence * 1000) / 1000,
  };
}

function scoreColor(
  models: Map<string, QuantizedModel>,
  useGbdt: boolean,
  pureGbdt: boolean,
  role: string,
  row: ColorFeatureRow,
): number {
  const heur = scoreColorHeuristic(row.features, role);
  if (useGbdt) {
    const m = models.get(role);
    if (m) {
      const p = predictProb(m, row.features);
      if (pureGbdt || role === "color_primary" || role === "color_secondary") return p;
      return 0.72 * p + 0.28 * heur;
    }
  }
  return heur;
}

function scoreFont(
  models: Map<string, QuantizedModel>,
  useGbdt: boolean,
  pureGbdt: boolean,
  role: "font_heading" | "font_body",
  row: FontFeatureRow,
): number {
  const heur = scoreFontHeuristic(row.features, role);
  if (useGbdt) {
    const m = models.get(role);
    if (m) {
      const p = predictProb(m, row.features);
      if (pureGbdt) return p;
      const w = role === "font_heading" ? 0.9 : 0.65;
      return w * p + (1 - w) * heur;
    }
  }
  return heur;
}

function scoreLogo(
  models: Map<string, QuantizedModel>,
  useGbdt: boolean,
  pureGbdt: boolean,
  row: LogoFeatureRow,
): number {
  const heur = scoreLogoHeuristic(row.features);
  if (useGbdt) {
    const m = models.get("logo");
    if (m) {
      const p = predictProb(m, row.features);
      return pureGbdt ? p : 0.9 * p + 0.1 * heur;
    }
  }
  return heur;
}

export function extractBrand(html: string, opts: ExtractOptions = {}): BrandTokens {
  const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
  const feat = extractFeatures(html, opts);
  const models = getModels();
  const hasGbdt = models.size > 0;
  const pureGbdt = opts.mode === "gbdt-pure" && hasGbdt;
  const useGbdt = opts.mode === "heuristic" ? false : hasGbdt;

  // ---- 1. Pick Color Roles with Perceptual Consistency Constraints ----
  const pickBestColor = (
    role: string,
    filter?: (row: ColorFeatureRow) => boolean,
    minConf = 0.0,
  ): ColorCandidate | null => {
    let bestRow: ColorFeatureRow | null = null;
    let bestScore = minConf;
    for (const row of feat.colors) {
      if (filter && !filter(row)) continue;
      const s = scoreColor(models, useGbdt, pureGbdt, role, row);
      if (s > bestScore) {
        bestScore = s;
        bestRow = row;
      }
    }
    return bestRow ? toColorCandidate(bestRow, bestScore) : null;
  };

  // Background first (anchors theme + text contrast checks)
  const background = pickBestColor("color_background", undefined, 0.0);
  const bgRgb: [number, number, number] = background ? background.rgb : [255, 255, 255];
  const bgLab = rgbToOklab(bgRgb[0], bgRgb[1], bgRgb[2]);
  const theme: "light" | "dark" = bgLab.L < 0.45 ? "dark" : "light";

  // Surface: distinct from background slightly, same light/dark side
  const surface = pickBestColor(
    "color_surface",
    (r) => {
      if (background && r.hex === background.hex) return false;
      const d = oklabDeltaE(rgbToOklab(r.rgb[0], r.rgb[1], r.rgb[2]), bgLab);
      const sameSide = theme === "dark" ? r.oklch[0] < 0.55 : r.oklch[0] > 0.72;
      return d > 0.008 && d < 0.45 && sameSide;
    },
    0.05,
  );

  // Text: must have readable contrast (>= 3.0) against background if any candidate qualifies
  const text =
    pickBestColor("color_text", (r) => contrastRatio(r.rgb, bgRgb) >= 3.2, 0.0) ??
    pickBestColor("color_text", (r) => !background || r.hex !== background.hex, 0.0);

  // Muted text: distinct from both background & main text, medium contrast
  const mutedText = pickBestColor(
    "color_muted",
    (r) => {
      if (background && r.hex === background.hex) return false;
      if (text && r.hex === text.hex) return false;
      const cr = contrastRatio(r.rgb, bgRgb);
      return cr >= 1.8 && cr <= 11;
    },
    0.05,
  );

  // Primary brand accent: distinct from background
  const primary = pickBestColor(
    "color_primary",
    (r) => {
      if (background && oklabDeltaE(rgbToOklab(r.rgb[0], r.rgb[1], r.rgb[2]), bgLab) < 0.06) return false;
      return true;
    },
    0.0,
  );

  // Secondary accent: perceptually distinct from primary, background, and text
  const primaryLab = primary ? rgbToOklab(primary.rgb[0], primary.rgb[1], primary.rgb[2]) : null;
  const secondary = pickBestColor(
    "color_secondary",
    (r) => {
      const lab = rgbToOklab(r.rgb[0], r.rgb[1], r.rgb[2]);
      if (background && oklabDeltaE(lab, bgLab) < 0.08) return false;
      if (primaryLab && oklabDeltaE(lab, primaryLab) < 0.1) return false;
      if (text && r.hex === text.hex) return false;
      return r.oklch[1] >= 0.035;
    },
    0.1,
  );

  // ---- 2. Pick Fonts ----
  const pickBestFont = (role: "font_heading" | "font_body"): FontCandidate | null => {
    let bestRow: FontFeatureRow | null = null;
    let bestScore = 0.0;
    for (const row of feat.fonts) {
      if (row.features[FF.IS_GENERIC] === 1) continue;
      const s = scoreFont(models, useGbdt, pureGbdt, role, row);
      if (s > bestScore) {
        bestScore = s;
        bestRow = row;
      }
    }
    return bestRow ? toFontCandidate(bestRow, bestScore) : null;
  };

  const headingFont = pickBestFont("font_heading");
  const bodyFont = pickBestFont("font_body") ?? headingFont;

  let monoFont: FontCandidate | null = null;
  for (const row of feat.fonts) {
    if (row.features[FF.IS_GENERIC] === 1) continue;
    if (row.features[FF.VAR_MONO] === 1 || row.features[FF.IS_MONO] === 1 || row.features[FF.SEL_CODE] > 0) {
      monoFont = toFontCandidate(row, 0.85);
      break;
    }
  }

  // ---- 3. Pick Logo ----
  let bestLogo: LogoCandidate | null = null;
  let bestLogoScore = 0.0;
  for (const row of feat.logos) {
    const s = scoreLogo(models, useGbdt, pureGbdt, row);
    if (s > bestLogoScore) {
      bestLogoScore = s;
      bestLogo = toLogoCandidate(row, s);
    }
  }

  // ---- 4. Build Ready-to-Use CSS Custom Properties (Rekarta --ds-* compatible) ----
  const cssVars: Record<string, string> = {};
  if (primary) cssVars["--ds-color-primary"] = primary.hex;
  if (secondary) cssVars["--ds-color-secondary"] = secondary.hex;
  if (background) cssVars["--ds-color-bg"] = background.hex;
  if (surface) cssVars["--ds-color-surface"] = surface.hex;
  if (text) cssVars["--ds-color-text"] = text.hex;
  if (mutedText) cssVars["--ds-color-muted"] = mutedText.hex;
  if (headingFont) cssVars["--ds-font-heading"] = headingFont.family;
  if (bodyFont) cssVars["--ds-font-body"] = bodyFont.family;
  if (monoFont) cssVars["--ds-font-mono"] = monoFont.family;
  if (feat.radius !== null) cssVars["--ds-radius"] = `${feat.radius}px`;

  const t1 = typeof performance !== "undefined" ? performance.now() : Date.now();

  return {
    colors: {
      primary,
      secondary,
      background,
      surface,
      text,
      mutedText,
    },
    theme,
    fonts: {
      heading: headingFont,
      body: bodyFont,
      mono: monoFont,
    },
    logo: bestLogo,
    radius: feat.radius,
    cssVars,
    meta: {
      name: feat.meta.name,
      tagline: feat.meta.tagline,
      engine: useGbdt ? "gbdt" : "heuristic",
      latencyMs: Math.round((t1 - t0) * 100) / 100,
      candidateCounts: {
        colors: feat.colors.length,
        fonts: feat.fonts.length,
        logos: feat.logos.length,
      },
    },
  };
}
