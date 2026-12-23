// Optional network helper (`brandxtract/fetch`): fetches HTML + up to 3 linked stylesheets
// with strict timeout & byte limits, then delegates to the pure zero-network `extractBrand`.

import { extractBrand } from "./extract.ts";
import type { BrandTokens, ExtractOptions } from "./types.ts";

export interface FetchBrandOptions extends Omit<ExtractOptions, "url" | "stylesheets"> {
  /** Max external CSS stylesheets to fetch alongside HTML (default 3). */
  maxStylesheets?: number;
  /** Per-request timeout in milliseconds (default 8000). */
  timeoutMs?: number;
  /** Custom User-Agent header. */
  userAgent?: string;
}

const MAX_HTML_BYTES = 1_500_000;
const MAX_CSS_BYTES = 512_000;

async function readTextCapped(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) return (await res.text()).slice(0, maxBytes);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
    if (total >= maxBytes) {
      await reader.cancel();
      break;
    }
  }
  const merged = new Uint8Array(Math.min(total, maxBytes));
  let offset = 0;
  for (const c of chunks) {
    const take = Math.min(c.byteLength, merged.byteLength - offset);
    if (take <= 0) break;
    merged.set(c.subarray(0, take), offset);
    offset += take;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(merged);
}

function findStylesheetUrls(html: string, baseUrl: string, limit: number): string[] {
  const urls: string[] = [];
  const seen = new Set<string>();
  const re = /<link\b[^>]*rel=["'][^"']*stylesheet[^"']*["'][^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null && urls.length < limit) {
    const hm = m[0].match(/href=["']([^"']+)["']/i);
    if (!hm) continue;
    const href = hm[1].trim();
    if (!href || /fonts\.(?:googleapis|bunny)\.(?:com|net)/i.test(href)) continue;
    try {
      const resolved = new URL(href, baseUrl).href;
      if (!seen.has(resolved) && (resolved.startsWith("http://") || resolved.startsWith("https://"))) {
        seen.add(resolved);
        urls.push(resolved);
      }
    } catch {
      // ignore invalid URL
    }
  }
  return urls;
}

export async function fetchBrand(url: string, opts: FetchBrandOptions = {}): Promise<BrandTokens> {
  const timeoutMs = opts.timeoutMs ?? 8000;
  const maxStylesheets = opts.maxStylesheets ?? 3;
  const headers = {
    "user-agent": opts.userAgent ?? "brandxtract/0.1 (+https://github.com/Ucok23/brandxtract)",
    accept: "text/html,application/xhtml+xml",
  };

  const res = await fetch(url, {
    headers,
    redirect: "follow",
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`brandxtract/fetch: HTTP ${res.status} fetching ${url}`);
  }
  const finalUrl = res.url || url;
  const html = await readTextCapped(res, MAX_HTML_BYTES);

  const cssUrls = findStylesheetUrls(html, finalUrl, maxStylesheets);
  const stylesheets = (
    await Promise.all(
      cssUrls.map(async (cssUrl) => {
        try {
          const r = await fetch(cssUrl, {
            headers: { ...headers, accept: "text/css,*/*" },
            redirect: "follow",
            signal: AbortSignal.timeout(Math.min(timeoutMs, 5000)),
          });
          if (!r.ok) return "";
          return await readTextCapped(r, MAX_CSS_BYTES);
        } catch {
          return "";
        }
      }),
    )
  ).filter(Boolean);

  return extractBrand(html, {
    url: finalUrl,
    stylesheets,
    mode: opts.mode,
  });
}
