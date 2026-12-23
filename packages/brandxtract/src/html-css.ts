// Fast single-pass HTML + CSS + Tailwind + SVG + metadata extractor.
// Zero DOM / jsdom / cssom dependencies; safe in Cloudflare Workers, Node, and browsers.

import { extractColorsFromCssValue, lookupTailwindColor, parseCssColor, type ParsedColor } from "./color.ts";
import type { FontCandidate, LogoCandidate } from "./types.ts";

export interface RawColorHit {
  color: ParsedColor;
  role:
    | "theme-color"
    | "var-primary"
    | "var-secondary"
    | "var-bg"
    | "var-surface"
    | "var-text"
    | "var-muted"
    | "var-status"
    | "bg-body"
    | "text-body"
    | "bg-cta"
    | "text-cta"
    | "bg-header"
    | "bg-surface"
    | "text-heading"
    | "svg-logo"
    | "border"
    | "bg-other"
    | "text-other";
  weight: number;
}

export interface RawFontHit {
  family: string;
  source: FontCandidate["source"];
  context: "google" | "font-face" | "var-heading" | "var-body" | "var-mono" | "heading" | "body" | "code" | "other";
  firstInStack: boolean;
  order: number;
}

export interface RawLogoCandidate {
  url: string | null;
  svg: string | null;
  kind: LogoCandidate["kind"];
  inHeaderOrNav: boolean;
  insideHomeLink: boolean;
  hasLogoKeyword: boolean;
  hasUiIconKeyword: boolean;
  isFirstInHeader: boolean;
  inFooter: boolean;
  width: number;
  height: number;
  svgChars: number;
  domPosNorm: number;
}

export interface ParsedPageSignals {
  colorHits: RawColorHit[];
  fontHits: RawFontHit[];
  logoCandidates: RawLogoCandidate[];
  radii: number[];
  name: string | null;
  tagline: string | null;
}

const VOID_TAGS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr",
]);

const VAR_PRIMARY_RE = /primary|brand|accent|cta|theme|key|highlight|main|action/i;
const VAR_SECONDARY_RE = /secondary|sub|alt|aux|tertiary-accent/i;
const VAR_BG_RE = /(?:^|[-_])(bg|background|canvas|page|base|body)(?:$|[-_])/i;
const VAR_SURFACE_RE = /surface|card|panel|elevated|popover|sheet|tile|box|muted-bg|subtle-bg|bg-2|bg-alt/i;
const VAR_TEXT_RE = /(?:^|[-_])(text|fg|foreground|ink|copy|heading|title|body-color)(?:$|[-_])/i;
const VAR_MUTED_RE = /muted|subtle|placeholder|caption|dim|secondary-text|text-2|text-muted/i;
const VAR_STATUS_RE = /error|danger|destructive|warn|warning|success|info|alert|red|green|yellow|invalid|valid/i;

const CTA_CLASS_RE = /\b(btn|button|cta|primary|action|submit|hero-btn|get-started|signup|sign-up)\b/i;
const CARD_CLASS_RE = /\b(card|panel|box|modal|surface|tile|popover|pricing|feature|testimonial|sheet)\b/i;
const LOGO_KW_RE = /logo|brand|wordmark|logomark|site-title|navbar-brand/i;
const UI_ICON_KW_RE =
  /search|menu|hamburger|burger|close|dismiss|arrow|chevron|caret|cart|bag|basket|account|profile|avatar|login|moon|sun|theme-toggle|dark-mode|light-mode|globe|lang|flag|twitter|x-icon|facebook|instagram|linkedin|youtube|tiktok|discord|slack|rss|share|bell|notif|star|heart|check|plus|minus|chevron|external|download|play/i;
const STATUS_CLASS_RE = /\b(error|danger|alert|warn|warning|success|badge-red|badge-green|toast)\b/i;

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)));
}

function resolveUrl(href: string, baseUrl?: string): string {
  const trimmed = href.trim();
  if (!trimmed || trimmed.startsWith("data:") || trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    return trimmed;
  }
  if (!baseUrl) return trimmed;
  try {
    return new URL(trimmed, baseUrl).href;
  } catch {
    return trimmed;
  }
}

function parseAttributes(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([a-zA-Z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    const key = m[1].toLowerCase();
    const val = m[2] ?? m[3] ?? m[4] ?? "";
    attrs[key] = decodeEntities(val);
  }
  return attrs;
}

function cleanFontName(raw: string): string | null {
  const s = raw.trim().replace(/^["']+|["']+$/g, "").trim();
  if (!s || s.startsWith("var(") || s.length > 64 || /[;{}()]/.test(s)) return null;
  return s;
}

function parseFontStack(
  val: string,
  context: RawFontHit["context"],
  source: FontCandidate["source"],
  orderRef: { n: number },
  out: RawFontHit[],
) {
  const parts = val.split(",");
  let validIdx = 0;
  for (const p of parts) {
    const fam = cleanFontName(p);
    if (!fam) continue;
    out.push({
      family: fam,
      source,
      context,
      firstInStack: validIdx === 0,
      order: orderRef.n++,
    });
    validIdx++;
    if (validIdx >= 4) break;
  }
}

function classifyVarRole(varName: string): RawColorHit["role"] | null {
  if (VAR_STATUS_RE.test(varName)) return "var-status";
  if (VAR_SURFACE_RE.test(varName)) return "var-surface";
  if (VAR_MUTED_RE.test(varName)) return "var-muted";
  if (VAR_PRIMARY_RE.test(varName)) return "var-primary";
  if (VAR_SECONDARY_RE.test(varName)) return "var-secondary";
  if (VAR_BG_RE.test(varName)) return "var-bg";
  if (VAR_TEXT_RE.test(varName)) return "var-text";
  return null;
}

function parsePxRadius(val: string): number | null {
  const m = val.trim().match(/^(\d+(?:\.\d+)?)(px|rem|em)?\b/i);
  if (!m) return null;
  const num = parseFloat(m[1]);
  if (!Number.isFinite(num) || num > 120) return null;
  const unit = (m[2] ?? "px").toLowerCase();
  return unit === "rem" || unit === "em" ? Math.round(num * 16) : Math.round(num);
}

// Pass 1 helper: harvest ALL CSS custom properties (--foo: value) across stylesheets & <style>,
// skipping @media (prefers-color-scheme: ...) overrides that aren't the default root, and resolve
// multi-hop var(--a) -> var(--b) references (up to 4 hops) plus RGB/HSL bare channel triplets.
function collectCssVars(css: string, rawVars: Map<string, string>) {
  const cleaned = css.replace(/\/\*[\s\S]*?\*\//g, " ");
  const re = /(--[a-zA-Z0-9_-]+)\s*:\s*([^;{}]+);/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(cleaned)) !== null) {
    const k = m[1].toLowerCase();
    const v = m[2].replace(/!important/gi, "").trim();
    if (v && !rawVars.has(k)) rawVars.set(k, v);
  }
}

function resolveCssVarMap(rawVars: Map<string, string>): Map<string, ParsedColor> {
  const resolved = new Map<string, ParsedColor>();

  const parseRaw = (val: string): ParsedColor | null => {
    const list = extractColorsFromCssValue(val);
    if (list.length > 0) return list[0];
    // Shadcn/Tailwind HSL triplet: "221.2 83.2% 53.3%"
    if (/^\d+(?:\.\d+)?\s+\d+(?:\.\d+)?%\s+\d+(?:\.\d+)?%$/.test(val)) {
      return parseCssColor(`hsl(${val})`);
    }
    // Tailwind RGB triplet: "15 23 42" or "15, 23, 42"
    if (/^\d{1,3}[\s,]+\d{1,3}[\s,]+\d{1,3}$/.test(val)) {
      return parseCssColor(`rgb(${val})`);
    }
    return null;
  };

  const resolveKey = (key: string, depth: number): ParsedColor | null => {
    if (resolved.has(key)) return resolved.get(key)!;
    if (depth > 4) return null;
    const raw = rawVars.get(key);
    if (!raw) return null;
    const direct = parseRaw(raw);
    if (direct) {
      resolved.set(key, direct);
      return direct;
    }
    // Follow var(--other) or rgb(var(--other)) / hsl(var(--other))
    const vm = raw.match(/var\(\s*(--[a-zA-Z0-9_-]+)/);
    if (vm) {
      const target = resolveKey(vm[1].toLowerCase(), depth + 1);
      if (target) {
        resolved.set(key, target);
        return target;
      }
    }
    return null;
  };

  for (const k of rawVars.keys()) {
    resolveKey(k, 0);
  }
  return resolved;
}

function parseCssBlock(
  css: string,
  colorHits: RawColorHit[],
  fontHits: RawFontHit[],
  radii: number[],
  cssVarColors: Map<string, ParsedColor>,
  orderRef: { n: number },
) {
  // Strip CSS comments quickly
  const cleaned = css.replace(/\/\*[\s\S]*?\*\//g, " ");
  const len = cleaned.length;
  let i = 0;

  // Iterative block scanner handles @media / @layer nesting without heavy regex backtracking.
  while (i < len) {
    // Find next '{'
    const open = cleaned.indexOf("{", i);
    if (open === -1) break;
    const selectorRaw = cleaned.slice(i, open).trim();

    // Handle nested at-rules (@media, @supports, @layer, @container) by descending inside
    if (/^@(?:media|supports|layer|container|document)\b/i.test(selectorRaw)) {
      // Skip explicit dark/light media overrides so they don't overwrite the default root theme
      if (/prefers-color-scheme\s*:\s*(?:dark|light)/i.test(selectorRaw)) {
        let d = 1;
        let k = open + 1;
        while (k < len && d > 0) {
          if (cleaned[k] === "{") d++;
          else if (cleaned[k] === "}") d--;
          k++;
        }
        i = k;
        continue;
      }
      i = open + 1;
      continue;
    }

    // Find matching '}'
    let depth = 1;
    let j = open + 1;
    while (j < len && depth > 0) {
      const ch = cleaned[j];
      if (ch === "{") depth++;
      else if (ch === "}") depth--;
      j++;
    }
    const body = cleaned.slice(open + 1, j - 1);
    i = j;

    if (!selectorRaw || /^@keyframes\b/i.test(selectorRaw)) continue;

    // @font-face
    if (/^@font-face\b/i.test(selectorRaw)) {
      const fm = body.match(/font-family\s*:\s*([^;]+)/i);
      if (fm) {
        parseFontStack(fm[1], "font-face", "font-face", orderRef, fontHits);
      }
      continue;
    }

    const sel = selectorRaw.toLowerCase();
    const isRootOrBody = /(?:^|,|\s)(html|body|:root)(?:$|[,\s.:#\[])/.test(sel);
    const isHeading = /(?:^|,|\s)(h1|h2|h3|\.heading|\.title|\.display|\.hero-title)(?:$|[,\s.:#\[])/.test(sel);
    const isCta = /(?:^|,|\s)(button|a\.btn|\[type=["']?submit["']?\])/.test(sel) || CTA_CLASS_RE.test(sel);
    const isHeader = /(?:^|,|\s)(header|nav|\.navbar|\.topbar)(?:$|[,\s.:#\[])/.test(sel);
    const isCard = CARD_CLASS_RE.test(sel);
    const isCode = /(?:^|,|\s)(code|pre|kbd|\.mono)(?:$|[,\s.:#\[])/.test(sel);
    const isStatus = STATUS_CLASS_RE.test(sel);

    // Split declarations on ';'
    const decls = body.split(";");
    for (const d of decls) {
      const colon = d.indexOf(":");
      if (colon === -1) continue;
      const prop = d.slice(0, colon).trim().toLowerCase();
      const val = d.slice(colon + 1).replace(/!important/gi, "").trim();
      if (!prop || !val) continue;

      // Custom properties: --brand-primary: #... or --font-heading: "..."
      if (prop.startsWith("--")) {
        if (/font/i.test(prop)) {
          const ctx: RawFontHit["context"] = /mono|code/i.test(prop)
            ? "var-mono"
            : /heading|display|title|serif/i.test(prop)
              ? "var-heading"
              : "var-body";
          parseFontStack(val, ctx, "var", orderRef, fontHits);
          continue;
        }
        if (/radius/i.test(prop)) {
          const r = parsePxRadius(val);
          if (r !== null && r > 0) radii.push(r);
          continue;
        }
        // Use pre-resolved multi-hop var value if available, else parse inline
        let parsedColor = cssVarColors.get(prop) ?? null;
        if (!parsedColor) {
          const parsedColors = extractColorsFromCssValue(val);
          if (parsedColors.length > 0) parsedColor = parsedColors[0];
          else if (/^\d+(?:\.\d+)?\s+\d+(?:\.\d+)?%\s+\d+(?:\.\d+)?%$/.test(val)) {
            parsedColor = parseCssColor(`hsl(${val})`);
          }
        }
        if (parsedColor) {
          cssVarColors.set(prop, parsedColor);
          const role = classifyVarRole(prop);
          if (role) {
            colorHits.push({ color: parsedColor, role, weight: isRootOrBody ? 2.5 : 1.5 });
          }
        }
        continue;
      }

      if (prop === "font-family") {
        const ctx: RawFontHit["context"] = isCode
          ? "code"
          : isHeading
            ? "heading"
            : isRootOrBody
              ? "body"
              : "other";
        parseFontStack(val, ctx, "css", orderRef, fontHits);
        continue;
      }

      if (prop === "border-radius" && (isCta || isCard)) {
        const r = parsePxRadius(val);
        if (r !== null && r > 0 && r <= 48) radii.push(r);
        continue;
      }

      const isBgProp = prop === "background" || prop === "background-color";
      const isColorProp = prop === "color";
      const isBorderProp = prop === "border" || prop === "border-color";
      if (!isBgProp && !isColorProp && !isBorderProp) continue;

      // Resolve var(--foo) if we saw it earlier
      let colors = extractColorsFromCssValue(val);
      if (colors.length === 0) {
        const vm = val.match(/var\(\s*(--[a-z0-9_-]+)/i);
        if (vm) {
          const resolved = cssVarColors.get(vm[1].toLowerCase());
          if (resolved) colors = [resolved];
        }
      }
      if (colors.length === 0) continue;

      for (const color of colors) {
        if (isStatus) {
          colorHits.push({ color, role: "var-status", weight: 1 });
        } else if (isBgProp) {
          if (isRootOrBody) colorHits.push({ color, role: "bg-body", weight: 3 });
          else if (isCta) colorHits.push({ color, role: "bg-cta", weight: 2.5 });
          else if (isHeader) colorHits.push({ color, role: "bg-header", weight: 1.5 });
          else if (isCard) colorHits.push({ color, role: "bg-surface", weight: 2 });
          else colorHits.push({ color, role: "bg-other", weight: 1 });
        } else if (isColorProp) {
          if (isRootOrBody) colorHits.push({ color, role: "text-body", weight: 3 });
          else if (isHeading) colorHits.push({ color, role: "text-heading", weight: 2 });
          else if (isCta) colorHits.push({ color, role: "text-cta", weight: 1.5 });
          else colorHits.push({ color, role: "text-other", weight: 1 });
        } else {
          colorHits.push({ color, role: "border", weight: 1 });
        }
      }
    }
  }
}

function parseTailwindClasses(
  classAttr: string,
  tag: string,
  inHeader: boolean,
  colorHits: RawColorHit[],
  radii: number[],
) {
  if (!classAttr) return;
  const tokens = classAttr.trim().split(/\s+/);
  const isBody = tag === "body" || tag === "html";
  const isHeading = tag === "h1" || tag === "h2" || tag === "h3";
  const isCta = tag === "button" || CTA_CLASS_RE.test(classAttr);
  const isCard = CARD_CLASS_RE.test(classAttr);
  const isStatus = STATUS_CLASS_RE.test(classAttr);

  const TW_RADIUS: Record<string, number> = {
    "rounded-sm": 2,
    rounded: 4,
    "rounded-md": 6,
    "rounded-lg": 8,
    "rounded-xl": 12,
    "rounded-2xl": 16,
    "rounded-3xl": 24,
  };

  for (const rawTok of tokens) {
    // Strip state/responsive prefixes (md:, hover:, dark:) — skip dark: variants for primary pass unless body
    const colonIdx = rawTok.lastIndexOf(":");
    const prefix = colonIdx !== -1 ? rawTok.slice(0, colonIdx) : "";
    if (prefix.includes("dark") && !isBody) continue;
    const tok = colonIdx !== -1 ? rawTok.slice(colonIdx + 1) : rawTok;

    if ((isCta || isCard) && tok in TW_RADIUS) {
      radii.push(TW_RADIUS[tok]);
      continue;
    }

    if (tok.startsWith("bg-")) {
      const c = lookupTailwindColor(tok.slice(3));
      if (!c) continue;
      if (isStatus) colorHits.push({ color: c, role: "var-status", weight: 1 });
      else if (isBody) colorHits.push({ color: c, role: "bg-body", weight: 3.5 });
      else if (isCta) colorHits.push({ color: c, role: "bg-cta", weight: 2.5 });
      else if (inHeader) colorHits.push({ color: c, role: "bg-header", weight: 1.5 });
      else if (isCard) colorHits.push({ color: c, role: "bg-surface", weight: 2 });
      else colorHits.push({ color: c, role: "bg-other", weight: 1 });
    } else if (tok.startsWith("text-")) {
      const c = lookupTailwindColor(tok.slice(5));
      if (!c) continue;
      if (isStatus) colorHits.push({ color: c, role: "var-status", weight: 1 });
      else if (isBody) colorHits.push({ color: c, role: "text-body", weight: 3.5 });
      else if (isHeading) colorHits.push({ color: c, role: "text-heading", weight: 2 });
      else if (isCta) colorHits.push({ color: c, role: "text-cta", weight: 1.5 });
      else colorHits.push({ color: c, role: "text-other", weight: 1 });
    } else if (tok.startsWith("border-")) {
      const c = lookupTailwindColor(tok.slice(7));
      if (c) colorHits.push({ color: c, role: "border", weight: 1 });
    } else if (tok.startsWith("from-") || tok.startsWith("to-")) {
      const c = lookupTailwindColor(tok.slice(tok.indexOf("-") + 1));
      if (c) colorHits.push({ color: c, role: isCta ? "bg-cta" : "bg-other", weight: 1.2 });
    }
  }
}

function parseGoogleFontsUrl(href: string, orderRef: { n: number }, fontHits: RawFontHit[]) {
  if (!/fonts\.(?:googleapis|bunny)\.(?:com|net)/i.test(href)) return;
  const re = /family=([^&:]+)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(href)) !== null) {
    const families = decodeURIComponent(m[1].replace(/\+/g, " ")).split("|");
    for (const f of families) {
      const name = cleanFontName(f.split(":")[0]);
      if (name) {
        fontHits.push({
          family: name,
          source: "google-fonts",
          context: "google",
          firstInStack: true,
          order: orderRef.n++,
        });
      }
    }
  }
}

export function parsePageSignals(
  html: string,
  opts: { url?: string; stylesheets?: string[] } = {},
): ParsedPageSignals {
  const colorHits: RawColorHit[] = [];
  const fontHits: RawFontHit[] = [];
  const logoCandidates: RawLogoCandidate[] = [];
  const radii: number[] = [];
  const orderRef = { n: 0 };

  let name: string | null = null;
  let titleFallback: string | null = null;
  let tagline: string | null = null;

  const len = html.length || 1;
  const htmlLower = html.toLowerCase();

  // Pass 1: Pre-collect CSS custom properties across all stylesheets AND inline <style> blocks
  // so multi-hop var(--a) -> var(--b) and forward references resolve cleanly.
  const rawCssVars = new Map<string, string>();
  if (opts.stylesheets) {
    for (const sheet of opts.stylesheets) {
      if (sheet) collectCssVars(sheet, rawCssVars);
    }
  }
  {
    let si = 0;
    while (si < html.length) {
      const sOpen = htmlLower.indexOf("<style", si);
      if (sOpen === -1) break;
      const gt = html.indexOf(">", sOpen);
      if (gt === -1) break;
      const sEnd = htmlLower.indexOf("</style>", gt + 1);
      const css = sEnd === -1 ? html.slice(gt + 1) : html.slice(gt + 1, sEnd);
      collectCssVars(css, rawCssVars);
      si = sEnd === -1 ? html.length : sEnd + 8;
    }
  }
  const cssVarColors = resolveCssVarMap(rawCssVars);

  // Parse external stylesheets with the fully resolved CSS variable map.
  if (opts.stylesheets) {
    for (const sheet of opts.stylesheets) {
      if (sheet) parseCssBlock(sheet, colorHits, fontHits, radii, cssVarColors, orderRef);
    }
  }

  const tagStack: string[] = [];
  let inHeaderDepth = 0;
  let inFooterDepth = 0;
  let inHomeLinkDepth = 0;
  let headerLogoSeen = false;
  let i = 0;

  while (i < html.length) {
    const lt = html.indexOf("<", i);
    if (lt === -1) break;

    // Skip HTML comments
    if (html.startsWith("<!--", lt)) {
      const end = html.indexOf("-->", lt + 4);
      i = end === -1 ? html.length : end + 3;
      continue;
    }

    const gt = html.indexOf(">", lt + 1);
    if (gt === -1) break;

    const rawTag = html.slice(lt + 1, gt).trim();
    i = gt + 1;
    if (!rawTag || rawTag[0] === "!" || rawTag[0] === "?") continue;

    // Closing tag
    if (rawTag[0] === "/") {
      const closeName = rawTag.slice(1).trim().split(/\s+/)[0].toLowerCase();
      if (closeName === "header" || closeName === "nav") inHeaderDepth = Math.max(0, inHeaderDepth - 1);
      if (closeName === "footer") inFooterDepth = Math.max(0, inFooterDepth - 1);
      if (closeName === "a" && inHomeLinkDepth > 0) inHomeLinkDepth--;
      const idx = tagStack.lastIndexOf(closeName);
      if (idx !== -1) tagStack.length = idx;
      continue;
    }

    const selfClosing = rawTag.endsWith("/");
    const spaceIdx = rawTag.search(/[\s/]/);
    const tag = (spaceIdx === -1 ? rawTag : rawTag.slice(0, spaceIdx)).toLowerCase();
    const attrStr = spaceIdx === -1 ? "" : rawTag.slice(spaceIdx, selfClosing ? -1 : undefined);
    const attrs = attrStr ? parseAttributes(attrStr) : {};
    const domPosNorm = lt / len;

    // Special raw-content tags: <style>, <script>, <title>, <svg>
    if (tag === "style" && !selfClosing) {
      const end = htmlLower.indexOf("</style>", i);
      const css = end === -1 ? html.slice(i) : html.slice(i, end);
      parseCssBlock(css, colorHits, fontHits, radii, cssVarColors, orderRef);
      i = end === -1 ? html.length : end + 8;
      continue;
    }

    if (tag === "script" && !selfClosing) {
      const end = htmlLower.indexOf("</script>", i);
      const body = end === -1 ? html.slice(i) : html.slice(i, end);
      if (attrs.type === "application/ld+json") {
        // Extract Organization/WebSite logo & name cleanly without brittle regex
        try {
          const parsed = JSON.parse(body);
          const items = Array.isArray(parsed) ? parsed : parsed["@graph"] ? parsed["@graph"] : [parsed];
          for (const item of items) {
            if (!item || typeof item !== "object") continue;
            if (!name && typeof item.name === "string" && item.name.length <= 60) name = item.name.trim();
            const logoField = item.logo;
            const logoUrl =
              typeof logoField === "string"
                ? logoField
                : logoField && typeof logoField.url === "string"
                  ? logoField.url
                  : null;
            if (logoUrl) {
              logoCandidates.push({
                url: resolveUrl(logoUrl, opts.url),
                svg: null,
                kind: "jsonld",
                inHeaderOrNav: false,
                insideHomeLink: false,
                hasLogoKeyword: true,
                hasUiIconKeyword: false,
                isFirstInHeader: false,
                inFooter: false,
                width: Number(logoField?.width) || 0,
                height: Number(logoField?.height) || 0,
                svgChars: 0,
                domPosNorm,
              });
            }
          }
        } catch {
          // Ignore invalid JSON-LD
        }
      }
      i = end === -1 ? html.length : end + 9;
      continue;
    }

    if (tag === "title" && !selfClosing) {
      const end = htmlLower.indexOf("</title>", i);
      if (end !== -1) {
        titleFallback = decodeEntities(html.slice(i, end).trim());
        i = end + 8;
      }
      continue;
    }

    if (tag === "svg" && !selfClosing) {
      const end = htmlLower.indexOf("</svg>", i);
      const svgFull = end === -1 ? html.slice(lt) : html.slice(lt, end + 6);
      const inHdr = inHeaderDepth > 0;
      const inHome = inHomeLinkDepth > 0;
      const metaText = `${attrs.class ?? ""} ${attrs.id ?? ""} ${attrs["aria-label"] ?? ""}`;
      const kw = LOGO_KW_RE.test(metaText);
      const uiKw = UI_ICON_KW_RE.test(metaText);
      if ((inHdr || inHome || kw) && svgFull.length <= 16_000) {
        // Extract fills from brand SVG
        const fillRe = /(?:fill|stroke)\s*=\s*["']([^"']+)["']/gi;
        let fm: RegExpExecArray | null;
        while ((fm = fillRe.exec(svgFull)) !== null) {
          const c = parseCssColor(fm[1]);
          if (c) colorHits.push({ color: c, role: "svg-logo", weight: inHome || kw ? 2.5 : 1.2 });
        }
        let w = parseFloat(attrs.width ?? "0") || 0;
        let h = parseFloat(attrs.height ?? "0") || 0;
        if ((!w || !h) && attrs.viewbox) {
          const vb = attrs.viewbox.trim().split(/[\s,]+/);
          if (vb.length === 4) {
            w = w || parseFloat(vb[2]) || 0;
            h = h || parseFloat(vb[3]) || 0;
          }
        }
        const isFirst = inHdr && !headerLogoSeen && !uiKw;
        if (isFirst) headerLogoSeen = true;
        logoCandidates.push({
          url: null,
          svg: svgFull,
          kind: "inline-svg",
          inHeaderOrNav: inHdr,
          insideHomeLink: inHome,
          hasLogoKeyword: kw,
          hasUiIconKeyword: uiKw,
          isFirstInHeader: isFirst,
          inFooter: inFooterDepth > 0,
          width: w,
          height: h,
          svgChars: svgFull.length,
          domPosNorm,
        });
      }
      i = end === -1 ? html.length : end + 6;
      continue;
    }

    // Track structural context
    const isVoid = selfClosing || VOID_TAGS.has(tag);
    if (!isVoid) {
      tagStack.push(tag);
      if (tag === "header" || tag === "nav") inHeaderDepth++;
      if (tag === "footer") inFooterDepth++;
      if (tag === "a") {
        const href = (attrs.href ?? "").trim();
        const isHome =
          href === "/" ||
          href === "./" ||
          href === "#top" ||
          (Boolean(opts.url) && resolveUrl(href, opts.url).replace(/\/$/, "") === opts.url!.replace(/\/$/, ""));
        if (isHome) inHomeLinkDepth++;
      }
    }

    // <meta> tags
    if (tag === "meta") {
      const mName = (attrs.name ?? attrs.property ?? "").toLowerCase();
      const content = attrs.content ?? "";
      if (mName === "theme-color" && content) {
        const c = parseCssColor(content);
        if (c) colorHits.push({ color: c, role: "theme-color", weight: 4 });
      } else if (mName === "og:site_name" && content && !name) {
        name = content.trim();
      } else if ((mName === "og:description" || mName === "description") && content && !tagline) {
        tagline = content.trim().slice(0, 200);
      } else if (mName === "og:image" && content) {
        logoCandidates.push({
          url: resolveUrl(content, opts.url),
          svg: null,
          kind: "og-image",
          inHeaderOrNav: false,
          insideHomeLink: false,
          hasLogoKeyword: LOGO_KW_RE.test(content),
          hasUiIconKeyword: false,
          isFirstInHeader: false,
          inFooter: false,
          width: 0,
          height: 0,
          svgChars: 0,
          domPosNorm,
        });
      }
      continue;
    }

    // <link> tags (fonts + icons)
    if (tag === "link") {
      const rel = (attrs.rel ?? "").toLowerCase();
      const href = attrs.href ?? "";
      if (!href) continue;
      if (rel.includes("stylesheet") || rel.includes("preload")) {
        parseGoogleFontsUrl(href, orderRef, fontHits);
      }
      if (rel.includes("apple-touch-icon")) {
        const sz = parseInt((attrs.sizes ?? "").split("x")[0], 10) || 180;
        logoCandidates.push({
          url: resolveUrl(href, opts.url),
          svg: null,
          kind: "apple-touch-icon",
          inHeaderOrNav: false,
          insideHomeLink: false,
          hasLogoKeyword: LOGO_KW_RE.test(href),
          hasUiIconKeyword: false,
          isFirstInHeader: false,
          inFooter: false,
          width: sz,
          height: sz,
          svgChars: 0,
          domPosNorm,
        });
      } else if (rel.includes("icon")) {
        const sz = parseInt((attrs.sizes ?? "").split("x")[0], 10) || 32;
        logoCandidates.push({
          url: resolveUrl(href, opts.url),
          svg: null,
          kind: "icon",
          inHeaderOrNav: false,
          insideHomeLink: false,
          hasLogoKeyword: LOGO_KW_RE.test(href),
          hasUiIconKeyword: false,
          isFirstInHeader: false,
          inFooter: false,
          width: sz,
          height: sz,
          svgChars: 0,
          domPosNorm,
        });
      }
      continue;
    }

    // <img> tags
    if (tag === "img" && attrs.src) {
      const inHdr = inHeaderDepth > 0;
      const inHome = inHomeLinkDepth > 0;
      const metaText = `${attrs.alt ?? ""} ${attrs.class ?? ""} ${attrs.id ?? ""} ${attrs.src}`;
      const kw = LOGO_KW_RE.test(metaText);
      const uiKw = UI_ICON_KW_RE.test(metaText);
      if (inHdr || inHome || kw) {
        const isFirst = inHdr && !headerLogoSeen && !uiKw;
        if (isFirst) headerLogoSeen = true;
        logoCandidates.push({
          url: resolveUrl(attrs.src, opts.url),
          svg: null,
          kind: "img",
          inHeaderOrNav: inHdr,
          insideHomeLink: inHome,
          hasLogoKeyword: kw,
          hasUiIconKeyword: uiKw,
          isFirstInHeader: isFirst,
          inFooter: inFooterDepth > 0,
          width: parseFloat(attrs.width ?? "0") || 0,
          height: parseFloat(attrs.height ?? "0") || 0,
          svgChars: 0,
          domPosNorm,
        });
      }
    }

    // Inline style="..."
    if (attrs.style) {
      const pseudoSelector = `${tag}${attrs.class ? "." + attrs.class.trim().split(/\s+/).join(".") : ""}`;
      parseCssBlock(`${pseudoSelector} { ${attrs.style} }`, colorHits, fontHits, radii, cssVarColors, orderRef);
    }

    // Tailwind utility classes
    if (attrs.class) {
      parseTailwindClasses(attrs.class, tag, inHeaderDepth > 0, colorHits, radii);
    }
  }

  if (!name && titleFallback) {
    // Strip common "Name — Tagline" or "Name | Tagline" suffixes
    const split = titleFallback.split(/\s+[—–|\-:]\s+/);
    name = split[0].trim().slice(0, 60) || titleFallback.slice(0, 60);
    if (!tagline && split.length > 1) {
      tagline = split.slice(1).join(" — ").trim().slice(0, 200);
    }
  }

  return { colorHits, fontHits, logoCandidates, radii, name, tagline };
}
