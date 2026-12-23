import type { BrandTokens, ExtractOptions } from "./index.d.ts";

export interface FetchBrandOptions extends Omit<ExtractOptions, "url" | "stylesheets"> {
  maxStylesheets?: number;
  timeoutMs?: number;
  userAgent?: string;
}

export declare function fetchBrand(url: string, opts?: FetchBrandOptions): Promise<BrandTokens>;
