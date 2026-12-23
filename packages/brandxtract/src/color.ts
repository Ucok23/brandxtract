// Pure-TS color parsing (hex, rgb/rgba, hsl/hsla, oklch, named, Tailwind palette),
// OKLab/OKLCH perceptual space, Delta-E clustering distance, and WCAG 2.1 contrast.

export interface ParsedColor {
  r: number; // 0..255
  g: number; // 0..255
  b: number; // 0..255
  a: number; // 0..1
  hex: string; // #rrggbb lowercase
}

export interface OKLab {
  L: number; // 0..1
  a: number;
  b: number;
}

export interface OKLCH {
  L: number; // 0..1
  C: number; // 0..~0.4
  H: number; // radians 0..2pi
}

const NAMED_COLORS: Record<string, [number, number, number]> = {
  white: [255, 255, 255],
  black: [0, 0, 0],
  red: [255, 0, 0],
  green: [0, 128, 0],
  blue: [0, 0, 255],
  yellow: [255, 255, 0],
  orange: [255, 165, 0],
  purple: [128, 0, 128],
  pink: [255, 192, 203],
  cyan: [0, 255, 255],
  magenta: [255, 0, 255],
  navy: [0, 0, 128],
  teal: [0, 128, 128],
  indigo: [75, 0, 130],
  violet: [238, 130, 238],
  crimson: [220, 20, 60],
  coral: [255, 127, 80],
  gold: [255, 215, 0],
  ivory: [255, 255, 240],
  beige: [245, 245, 220],
  snow: [255, 250, 250],
  whitesmoke: [245, 245, 245],
  ghostwhite: [248, 248, 255],
  gray: [128, 128, 128],
  grey: [128, 128, 128],
  silver: [192, 192, 192],
  dimgray: [105, 105, 105],
  slategray: [112, 128, 144],
  darkgray: [169, 169, 169],
  lightgray: [211, 211, 211],
  midnightblue: [25, 25, 112],
  royalblue: [65, 105, 225],
  dodgerblue: [30, 144, 255],
  tomato: [255, 99, 71],
  emerald: [16, 185, 129],
};

// Compact Tailwind CSS v3/v4 default palette (subset of all 22 families x 11 shades = 242 colors).
// Stored as space-separated hex per family to keep bundle tiny.
const TW_SHADES = ["50", "100", "200", "300", "400", "500", "600", "700", "800", "900", "950"] as const;
const TW_PALETTE_RAW: Record<string, string> = {
  slate: "f8fafc f1f5f9 e2e8f0 cbd5e1 94a3b8 64748b 475569 334155 1e293b 0f172a 020617",
  gray: "f9fafb f3f4f6 e5e7eb d1d5db 9ca3af 6b7280 4b5563 374151 1f2937 111827 030712",
  zinc: "fafafa f4f4f5 e4e4e7 d4d4d8 a1a1aa 71717a 52525b 3f3f46 27272a 18181b 09090b",
  neutral: "fafafa f5f5f5 e5e5e5 d4d4d4 a3a3a3 737373 525252 404040 262626 171717 0a0a0a",
  stone: "fafaf9 f5f5f4 e7e5e4 d6d3d1 a8a29e 78716c 57534e 44403c 292524 1c1917 0c0a09",
  red: "fef2f2 fee2e2 fecaca fca5a5 f87171 ef4444 dc2626 b91c1c 991b1b 7f1d1d 450a0a",
  orange: "fff7ed ffedd5 fed7aa fdba74 fb923c f97316 ea580c c2410c 9a3412 7c2d12 431407",
  amber: "fffbeb fef3c7 fde68a fcd34d fbbf24 f59e0b d97706 b45309 92400e 78350f 451a03",
  yellow: "fefce8 fef9c3 fef08a fde047 facc15 eab308 ca8a04 a16207 854d0e 713f12 422006",
  lime: "f7fee7 ecfccb d9f99d bef264 a3e635 84cc16 65a30d 4d7c0f 3f6212 365314 1a2e05",
  green: "f0fdf4 dcfce7 bbf7d0 86efac 4ade80 22c55e 16a34a 15803d 166534 14532d 052e16",
  emerald: "ecfdf5 d1fae5 a7f3d0 6ee7b7 34d399 10b981 059669 047857 065f46 064e3b 022c22",
  teal: "f0fdfa ccfbf1 99f6e4 5eead4 2dd4bf 14b8a6 0d9488 0f766e 115e59 134e4a 042f2e",
  cyan: "ecfeff cffafe a5f3fc 67e8f9 22d3ee 06b6d4 0891b2 0e7490 155e75 164e63 083344",
  sky: "f0f9ff e0f2fe bae6fd 7dd3fc 38bdf8 0ea5e9 0284c7 0369a1 075985 0c4a6e 082f49",
  blue: "eff6ff dbeafe bfdbfe 93c5fd 60a5fa 3b82f6 2563eb 1d4ed8 1e40af 1e3a8a 172554",
  indigo: "eef2ff e0e7ff c7d2fe a5b4fc 818cf8 6366f1 4f46e5 4338ca 3730a3 312e81 1e1b4b",
  violet: "f5f3ff ede9fe ddd6fe c4b5fd a78bfa 8b5cf6 7c3aed 6d28d9 5b21b6 4c1d95 2e1065",
  purple: "faf5ff f3e8ff e9d5ff d8b4fe c084fc a855f7 9333ea 7e22ce 6b21a8 581c87 3b0764",
  fuchsia: "fdf4ff fae8ff f5d0fe f0abfc e879f9 d946ef c026d3 a21caf 86198f 701a75 4a044e",
  pink: "fdf2f8 fce7f3 fbcfe8 f9a8d4 f472b6 ec4899 db2777 be185d 9d174d 831843 500724",
  rose: "fff1f2 ffe4e6 fecdd3 fda4af fb7185 f43f5e e11d48 be123c 9f1239 881337 4c0519",
};

const TW_MAP = new Map<string, string>();
TW_MAP.set("white", "#ffffff");
TW_MAP.set("black", "#000000");
for (const [family, list] of Object.entries(TW_PALETTE_RAW)) {
  const parts = list.split(" ");
  for (let i = 0; i < TW_SHADES.length; i++) {
    TW_MAP.set(`${family}-${TW_SHADES[i]}`, `#${parts[i]}`);
  }
}

export function lookupTailwindColor(token: string): ParsedColor | null {
  const clean = token.split("/")[0].toLowerCase();
  if (clean.startsWith("[") && clean.endsWith("]")) {
    return parseCssColor(clean.slice(1, -1));
  }
  const hex = TW_MAP.get(clean);
  return hex ? parseCssColor(hex) : null;
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

export function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) => clampByte(n).toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function parseAlpha(raw: string | undefined): number {
  if (!raw) return 1;
  const s = raw.trim();
  if (s.endsWith("%")) return Math.max(0, Math.min(1, parseFloat(s) / 100));
  const n = parseFloat(s);
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 1;
}

function hslToRgb(hDeg: number, sPct: number, lPct: number): [number, number, number] {
  const h = (((hDeg % 360) + 360) % 360) / 360;
  const s = Math.max(0, Math.min(1, sPct / 100));
  const l = Math.max(0, Math.min(1, lPct / 100));
  if (s === 0) {
    const v = clampByte(l * 255);
    return [v, v, v];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue2rgb = (t: number) => {
    let x = t;
    if (x < 0) x += 1;
    if (x > 1) x -= 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  return [
    clampByte(hue2rgb(h + 1 / 3) * 255),
    clampByte(hue2rgb(h) * 255),
    clampByte(hue2rgb(h - 1 / 3) * 255),
  ];
}

function linearToSrgb(c: number): number {
  const x = Math.max(0, Math.min(1, c));
  return x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
}

function srgbToLinear(c: number): number {
  const x = c / 255;
  return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
}

export function oklchToRgb(L: number, C: number, hDeg: number): [number, number, number] {
  const hRad = (hDeg * Math.PI) / 180;
  const a = C * Math.cos(hRad);
  const b = C * Math.sin(hRad);

  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  const rLin = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const gLin = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const bLin = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;

  return [
    clampByte(linearToSrgb(rLin) * 255),
    clampByte(linearToSrgb(gLin) * 255),
    clampByte(linearToSrgb(bLin) * 255),
  ];
}

export function rgbToOklab(r: number, g: number, b: number): OKLab {
  const rl = srgbToLinear(r);
  const gl = srgbToLinear(g);
  const bl = srgbToLinear(b);

  const l = Math.cbrt(0.4122214708 * rl + 0.5363325363 * gl + 0.0514459929 * bl);
  const m = Math.cbrt(0.2119034982 * rl + 0.6806995451 * gl + 0.1073969566 * bl);
  const s = Math.cbrt(0.0883024619 * rl + 0.2817188376 * gl + 0.6299787005 * bl);

  return {
    L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
}

export function rgbToOklch(r: number, g: number, b: number): OKLCH {
  const lab = rgbToOklab(r, g, b);
  const C = Math.hypot(lab.a, lab.b);
  let H = Math.atan2(lab.b, lab.a);
  if (H < 0) H += Math.PI * 2;
  return { L: lab.L, C, H };
}

export function oklabDeltaE(a: OKLab, b: OKLab): number {
  const dL = a.L - b.L;
  const da = a.a - b.a;
  const db = a.b - b.b;
  return Math.sqrt(dL * dL + da * da + db * db);
}

export function relativeLuminance(r: number, g: number, b: number): number {
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

export function contrastRatio(rgb1: [number, number, number], rgb2: [number, number, number]): number {
  const l1 = relativeLuminance(rgb1[0], rgb1[1], rgb1[2]);
  const l2 = relativeLuminance(rgb2[0], rgb2[1], rgb2[2]);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

export function parseCssColor(raw: string): ParsedColor | null {
  const s = raw.trim().toLowerCase();
  if (!s || s === "transparent" || s === "none" || s === "inherit" || s === "currentcolor") {
    return null;
  }

  // Hex: #rgb, #rgba, #rrggbb, #rrggbbaa
  if (s[0] === "#") {
    const h = s.slice(1);
    if (h.length === 3 || h.length === 4) {
      const r = parseInt(h[0] + h[0], 16);
      const g = parseInt(h[1] + h[1], 16);
      const b = parseInt(h[2] + h[2], 16);
      const a = h.length === 4 ? parseInt(h[3] + h[3], 16) / 255 : 1;
      if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) || a < 0.15) return null;
      return { r, g, b, a, hex: rgbToHex(r, g, b) };
    }
    if (h.length === 6 || h.length === 8) {
      const r = parseInt(h.slice(0, 2), 16);
      const g = parseInt(h.slice(2, 4), 16);
      const b = parseInt(h.slice(4, 6), 16);
      const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
      if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) || a < 0.15) return null;
      return { r, g, b, a, hex: rgbToHex(r, g, b) };
    }
    return null;
  }

  // Named colors
  const named = NAMED_COLORS[s];
  if (named) {
    return { r: named[0], g: named[1], b: named[2], a: 1, hex: rgbToHex(named[0], named[1], named[2]) };
  }

  // rgb() / rgba()
  if (s.startsWith("rgb(") || s.startsWith("rgba(")) {
    const inner = s.slice(s.indexOf("(") + 1, s.lastIndexOf(")"));
    const [channelsPart, alphaSlash] = inner.split("/");
    const parts = channelsPart
      .trim()
      .split(/[\s,]+/)
      .filter(Boolean);
    if (parts.length < 3) return null;
    const parseChannel = (p: string) =>
      p.endsWith("%") ? (parseFloat(p) / 100) * 255 : parseFloat(p);
    const r = clampByte(parseChannel(parts[0]));
    const g = clampByte(parseChannel(parts[1]));
    const b = clampByte(parseChannel(parts[2]));
    const a = parseAlpha(alphaSlash ?? parts[3]);
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) || a < 0.15) return null;
    return { r, g, b, a, hex: rgbToHex(r, g, b) };
  }

  // hsl() / hsla()
  if (s.startsWith("hsl(") || s.startsWith("hsla(")) {
    const inner = s.slice(s.indexOf("(") + 1, s.lastIndexOf(")"));
    const [channelsPart, alphaSlash] = inner.split("/");
    const parts = channelsPart
      .trim()
      .split(/[\s,]+/)
      .filter(Boolean);
    if (parts.length < 3) return null;
    const h = parseFloat(parts[0]);
    const sat = parseFloat(parts[1]);
    const lig = parseFloat(parts[2]);
    const a = parseAlpha(alphaSlash ?? parts[3]);
    if (Number.isNaN(h) || Number.isNaN(sat) || Number.isNaN(lig) || a < 0.15) return null;
    const [r, g, b] = hslToRgb(h, sat, lig);
    return { r, g, b, a, hex: rgbToHex(r, g, b) };
  }

  // oklch()
  if (s.startsWith("oklch(")) {
    const inner = s.slice(6, s.lastIndexOf(")"));
    const [channelsPart, alphaSlash] = inner.split("/");
    const parts = channelsPart
      .trim()
      .split(/[\s,]+/)
      .filter(Boolean);
    if (parts.length < 3) return null;
    const L = parts[0].endsWith("%") ? parseFloat(parts[0]) / 100 : parseFloat(parts[0]);
    const C = parseFloat(parts[1]);
    const H = parseFloat(parts[2]);
    const a = parseAlpha(alphaSlash);
    if (Number.isNaN(L) || Number.isNaN(C) || Number.isNaN(H) || a < 0.15) return null;
    const [r, g, b] = oklchToRgb(L, C, H);
    return { r, g, b, a, hex: rgbToHex(r, g, b) };
  }

  return null;
}

// Regex for extracting inline color literals out of composite CSS values (gradients, borders, shorthands).
const COLOR_TOKEN_RE =
  /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{4}|[0-9a-f]{3})\b|rgba?\([^)]+\)|hsla?\([^)]+\)|oklch\([^)]+\)/gi;

export function extractColorsFromCssValue(value: string): ParsedColor[] {
  const direct = parseCssColor(value);
  if (direct) return [direct];
  const out: ParsedColor[] = [];
  COLOR_TOKEN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = COLOR_TOKEN_RE.exec(value)) !== null) {
    const c = parseCssColor(m[0]);
    if (c) out.push(c);
  }
  return out;
}
