export interface ExtractOptions {
  /** Optional page URL used only for resolving relative logo/icon paths (never fetched). */
  url?: string;
  /** Optional raw CSS stylesheet contents fetched externally alongside the HTML. */
  stylesheets?: string[];
  /** Override inference mode: "auto" uses quantized GBDT weights when loaded, "heuristic" forces rule baseline. */
  mode?: "auto" | "gbdt" | "gbdt-pure" | "heuristic";
}

export interface ColorCandidate {
  hex: string;
  rgb: [number, number, number];
  oklch: [number, number, number];
  confidence: number;
}

export interface FontCandidate {
  family: string;
  source: "google-fonts" | "font-face" | "css" | "var";
  confidence: number;
}

export interface LogoCandidate {
  url: string | null;
  svg: string | null;
  kind: "inline-svg" | "img" | "apple-touch-icon" | "icon" | "og-image" | "jsonld";
  confidence: number;
}

export interface BrandTokens {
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
  /** Ready-to-use CSS custom properties (compatible with Rekarta --ds-* tokens). */
  cssVars: Record<string, string>;
  meta: {
    name: string | null;
    tagline: string | null;
    engine: "gbdt" | "heuristic";
    latencyMs: number;
    candidateCounts: {
      colors: number;
      fonts: number;
      logos: number;
    };
  };
}

export interface ColorFeatureRow {
  hex: string;
  rgb: [number, number, number];
  oklch: [number, number, number];
  features: number[];
}

export interface FontFeatureRow {
  family: string;
  source: FontCandidate["source"];
  features: number[];
}

export interface LogoFeatureRow {
  url: string | null;
  svg: string | null;
  kind: LogoCandidate["kind"];
  features: number[];
}

export interface ExtractedFeatureSet {
  colorFeatureNames: readonly string[];
  fontFeatureNames: readonly string[];
  logoFeatureNames: readonly string[];
  colors: ColorFeatureRow[];
  fonts: FontFeatureRow[];
  logos: LogoFeatureRow[];
  radius: number | null;
  meta: {
    name: string | null;
    tagline: string | null;
  };
}
