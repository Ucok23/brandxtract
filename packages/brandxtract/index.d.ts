export interface ExtractOptions {
  url?: string;
  stylesheets?: string[];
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

export interface ExtractedFeatureSet {
  colorFeatureNames: readonly string[];
  fontFeatureNames: readonly string[];
  logoFeatureNames: readonly string[];
  colors: Array<{ hex: string; rgb: [number, number, number]; oklch: [number, number, number]; features: number[] }>;
  fonts: Array<{ family: string; source: FontCandidate["source"]; features: number[] }>;
  logos: Array<{ url: string | null; svg: string | null; kind: LogoCandidate["kind"]; features: number[] }>;
  radius: number | null;
  meta: { name: string | null; tagline: string | null };
}

export interface QuantizedModel {
  name: string;
  baseScore: number;
  numFeatures: number;
  numTrees: number;
  treeStarts: Uint32Array;
  data: Uint8Array;
}

export interface TreeNodeSpec {
  feature?: number;
  threshold?: number;
  left?: TreeNodeSpec;
  right?: TreeNodeSpec;
  value?: number;
}

export interface ModelSpec {
  name: string;
  baseScore: number;
  numFeatures: number;
  trees: TreeNodeSpec[];
}

export declare const COLOR_FEATURE_NAMES: readonly string[];
export declare const FONT_FEATURE_NAMES: readonly string[];
export declare const LOGO_FEATURE_NAMES: readonly string[];
export declare const MODEL_META: {
  format: string;
  version: string;
  trainedSites: number;
  generatedAt: string | null;
};

export declare function extractBrand(html: string, opts?: ExtractOptions): BrandTokens;
export declare function extractFeatures(html: string, opts?: ExtractOptions): ExtractedFeatureSet;
export declare function setCustomModelBundle(bundle: Map<string, QuantizedModel> | null): void;
export declare function decodeModelBundle(bytes: Uint8Array): Map<string, QuantizedModel>;
export declare function encodeModelBundle(specs: ModelSpec[]): Uint8Array;
export declare function predictRaw(model: QuantizedModel, features: readonly number[]): number;
export declare function predictProb(model: QuantizedModel, features: readonly number[]): number;
export declare function base64ToBytes(b64: string): Uint8Array;
export declare function bytesToBase64(bytes: Uint8Array): string;
export declare function contrastRatio(rgb1: [number, number, number], rgb2: [number, number, number]): number;
