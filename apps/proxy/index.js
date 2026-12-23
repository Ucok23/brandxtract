// Optional Cloudflare Worker CORS relay for the GitHub Pages playground.
// Deploy on free Cloudflare Workers (100k req/day), then pass `?proxy=https://your-worker.workers.dev`
// or set `PROXY_ENDPOINT` in apps/site/app.js so ANY live URL works reliably from GitHub Pages.

const MAX_HTML = 1_500_000;
const MAX_CSS = 512_000;

function isPublicUrl(raw) {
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
      h.endsWith(".local")
    );
  } catch {
    return false;
  }
}

function findStylesheets(html, baseUrl, limit = 3) {
  const urls = [];
  const seen = new Set();
  const re = /<link\b[^>]*rel=["'][^"']*stylesheet[^"']*["'][^>]*>/gi;
  let m;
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
      // ignore
    }
  }
  return urls;
}

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, OPTIONS",
  "content-type": "application/json; charset=utf-8",
};

export default {
  async fetch(req) {
    if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
    const target = new URL(req.url).searchParams.get("url") || "";
    if (!isPublicUrl(target)) {
      return new Response(JSON.stringify({ error: "Invalid or private URL" }), { status: 400, headers: CORS });
    }
    const headers = {
      "user-agent": "Mozilla/5.0 (compatible; brandxtract-demo/0.1)",
      accept: "text/html,application/xhtml+xml,*/*;q=0.8",
    };
    try {
      const r = await fetch(target, { headers, redirect: "follow", signal: AbortSignal.timeout(9000) });
      if (!r.ok) return new Response(JSON.stringify({ error: `HTTP ${r.status}` }), { status: 502, headers: CORS });
      const finalUrl = r.url || target;
      const html = (await r.text()).slice(0, MAX_HTML);
      const cssUrls = findStylesheets(html, finalUrl, 3);
      const stylesheets = (
        await Promise.all(
          cssUrls.map(async (cu) => {
            try {
              const cr = await fetch(cu, { headers: { ...headers, accept: "text/css,*/*" }, redirect: "follow", signal: AbortSignal.timeout(4500) });
              return cr.ok ? (await cr.text()).slice(0, MAX_CSS) : "";
            } catch {
              return "";
            }
          }),
        )
      ).filter(Boolean);

      return new Response(JSON.stringify({ finalUrl, html, stylesheets }), { headers: CORS });
    } catch (e) {
      return new Response(JSON.stringify({ error: String(e) }), { status: 502, headers: CORS });
    }
  },
};
