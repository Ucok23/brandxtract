#!/usr/bin/env node
// Local static server for `_site/` with a built-in `/__fetch?url=...` proxy
// so any live website URL works in the browser playground without CORS errors.

import { createReadStream, existsSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(import.meta.url), "..", "..");
const siteDir = join(root, "_site");
const port = Number(process.env.PORT || 4173);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
};

const MAX_HTML = 1_500_000;
const MAX_CSS = 512_000;

function isSafePublicUrl(raw) {
  try {
    const u = new URL(raw);
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    const h = u.hostname.toLowerCase();
    if (
      h === "localhost" ||
      h === "127.0.0.1" ||
      h === "::1" ||
      h.startsWith("10.") ||
      h.startsWith("192.168.") ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
      h.endsWith(".local")
    ) {
      return false;
    }
    return true;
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
      if (!seen.has(resolved) && isSafePublicUrl(resolved)) {
        seen.add(resolved);
        urls.push(resolved);
      }
    } catch {
      // ignore invalid URL
    }
  }
  return urls;
}

async function handleProxyFetch(targetUrl, res) {
  if (!isSafePublicUrl(targetUrl)) {
    res.writeHead(400, { "content-type": "application/json" });
    return res.end(JSON.stringify({ error: "Only public http/https URLs are allowed" }));
  }
  const headers = {
    "user-agent":
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  };
  try {
    const r = await fetch(targetUrl, { headers, redirect: "follow", signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const finalUrl = r.url || targetUrl;
    const html = (await r.text()).slice(0, MAX_HTML);
    const cssUrls = findStylesheets(html, finalUrl, 3);
    const stylesheets = (
      await Promise.all(
        cssUrls.map(async (cu) => {
          try {
            const cr = await fetch(cu, {
              headers: { ...headers, accept: "text/css,*/*" },
              redirect: "follow",
              signal: AbortSignal.timeout(5000),
            });
            return cr.ok ? (await cr.text()).slice(0, MAX_CSS) : "";
          } catch {
            return "";
          }
        }),
      )
    ).filter(Boolean);

    res.writeHead(200, {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": "*",
    });
    res.end(JSON.stringify({ finalUrl, html, stylesheets }));
  } catch (e) {
    res.writeHead(502, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: e instanceof Error ? e.message : String(e) }));
  }
}

createServer((req, res) => {
  const parsed = new URL(req.url || "/", `http://127.0.0.1:${port}`);
  if (parsed.pathname === "/__fetch") {
    const target = parsed.searchParams.get("url") || "";
    return void handleProxyFetch(target, res);
  }
  const rel = parsed.pathname === "/" ? "index.html" : parsed.pathname.replace(/^\/+/, "");
  const filePath = resolve(siteDir, rel);
  if (!filePath.startsWith(siteDir) || !existsSync(filePath)) {
    res.writeHead(404, { "content-type": "text/plain" });
    return res.end("Not found");
  }
  res.writeHead(200, { "content-type": MIME[extname(filePath)] || "application/octet-stream" });
  createReadStream(filePath).pipe(res);
}).listen(port, "127.0.0.1", () => {
  console.log(`brandxtract playground & docs: http://127.0.0.1:${port} (with local /__fetch proxy)`);
});
