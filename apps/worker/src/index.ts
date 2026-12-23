// Cloudflare Worker serving https://brandextract.rekarta.com:
//   - Static playground, docs, benchmarks & ESM dist/ via ASSETS binding
//   - GET  /__fetch?url=...       SSRF-safe HTML + up to 3 external stylesheets relay for browser playground
//   - GET  /api/extract?url=...   Edge extraction API running brandxtract directly in Cloudflare Workers
//   - POST /api/extract           Body: raw HTML (or JSON { html, url?, stylesheets?, mode? })

import { extractBrand } from "../../../packages/brandxtract/src/index.ts";

interface Env {
  ASSETS: { fetch(req: Request): Promise<Response> };
}

const MAX_HTML = 1_500_000;
const MAX_CSS = 512_000;

const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type",
};

function isPublicUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    const h = u.hostname.toLowerCase();
    return !(
      h === "localhost" ||
      h === "127.0.0.1" ||
      h === "::1" ||
      h.startsWith("10.") ||
      h.startsWith("192.168.") ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
      h.endsWith(".local") ||
      h.endsWith(".internal")
    );
  } catch {
    return false;
  }
}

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
  let off = 0;
  for (const c of chunks) {
    const take = Math.min(c.byteLength, merged.byteLength - off);
    if (take <= 0) break;
    merged.set(c.subarray(0, take), off);
    off += take;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(merged);
}

function findStylesheets(html: string, baseUrl: string, limit = 3): string[] {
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
      if (!seen.has(resolved) && isPublicUrl(resolved)) {
        seen.add(resolved);
        urls.push(resolved);
      }
    } catch {
      // ignore invalid URL
    }
  }
  return urls;
}

async function fetchPageAssets(targetUrl: string): Promise<{ finalUrl: string; html: string; stylesheets: string[] }> {
  const headers = {
    "user-agent":
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  };
  const r = await fetch(targetUrl, {
    headers,
    redirect: "follow",
    signal: AbortSignal.timeout(9000),
  });
  if (!r.ok) {
    throw new Error(`HTTP ${r.status}`);
  }
  const finalUrl = r.url || targetUrl;
  const html = await readTextCapped(r, MAX_HTML);
  const cssUrls = findStylesheets(html, finalUrl, 3);
  const stylesheets = (
    await Promise.all(
      cssUrls.map(async (cu) => {
        try {
          const cr = await fetch(cu, {
            headers: { ...headers, accept: "text/css,*/*" },
            redirect: "follow",
            signal: AbortSignal.timeout(4500),
          });
          return cr.ok ? await readTextCapped(cr, MAX_CSS) : "";
        } catch {
          return "";
        }
      }),
    )
  ).filter(Boolean);

  return { finalUrl, html, stylesheets };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);

    if (req.method === "OPTIONS" && (url.pathname === "/__fetch" || url.pathname.startsWith("/api/"))) {
      return new Response(null, { status: 204, headers: JSON_HEADERS });
    }

    // Playground HTML + CSS relay (same-origin on brandextract.rekarta.com => zero CORS issues)
    if (url.pathname === "/__fetch") {
      if (req.method !== "GET") return json({ error: "GET only" }, 405);
      const target = url.searchParams.get("url") || "";
      if (!isPublicUrl(target)) return json({ error: "Only public http/https URLs are allowed" }, 400);
      try {
        const data = await fetchPageAssets(target);
        return json(data);
      } catch (e) {
        return json({ error: e instanceof Error ? e.message : String(e) }, 502);
      }
    }

    // Edge extraction API: GET /api/extract?url=... or POST /api/extract
    if (url.pathname === "/api/extract") {
      try {
        if (req.method === "GET") {
          const target = url.searchParams.get("url") || "";
          const mode = (url.searchParams.get("mode") || "auto") as "auto" | "gbdt" | "gbdt-pure" | "heuristic";
          if (!isPublicUrl(target)) return json({ error: "Provide a valid public ?url=https://..." }, 400);
          const { finalUrl, html, stylesheets } = await fetchPageAssets(target);
          return json(extractBrand(html, { url: finalUrl, stylesheets, mode }));
        }
        if (req.method === "POST") {
          const ct = (req.headers.get("content-type") || "").toLowerCase();
          if (ct.includes("application/json")) {
            const body = (await req.json()) as {
              html?: string;
              url?: string;
              stylesheets?: string[];
              mode?: "auto" | "gbdt" | "gbdt-pure" | "heuristic";
            };
            if (!body.html) return json({ error: "Missing html field" }, 400);
            return json(
              extractBrand(body.html, {
                url: body.url,
                stylesheets: body.stylesheets,
                mode: body.mode,
              }),
            );
          }
          const html = await readTextCapped(req, MAX_HTML);
          const target = url.searchParams.get("url") || undefined;
          const mode = (url.searchParams.get("mode") || "auto") as "auto" | "gbdt" | "gbdt-pure" | "heuristic";
          return json(extractBrand(html, { url: target, mode }));
        }
        return json({ error: "GET or POST only" }, 405);
      } catch (e) {
        return json({ error: e instanceof Error ? e.message : String(e) }, 502);
      }
    }

    // Static assets (index.html, docs.html, benchmarks.html, dist/*.js)
    return env.ASSETS.fetch(req);
  },
};
