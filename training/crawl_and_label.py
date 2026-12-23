#!/usr/bin/env python3
"""Async Playwright crawler + Computed-Style Ground-Truth Oracle (+ optional VLM refinement).

For each URL:
  1. Fetches raw HTML + up to 3 external stylesheets (what `brandxtract` sees at inference time).
  2. Renders the page in real headless Chromium to measure the TRUE visually painted:
     - background, surface, text, mutedText, primary, secondary colors
     - heading & body computed font families
     - primary visible brand logo URL / inline SVG flag
  3. Optionally refines primary/secondary brand colors with a Vision LLM (Gemini Flash / OpenAI).
  4. Appends incrementally to a resumable JSONL file so Colab disconnects never lose progress.
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import json
import os
import re
import shutil
from pathlib import Path
from typing import Any
from urllib.parse import urljoin

import httpx
from playwright.async_api import async_playwright
from tqdm import tqdm

ORACLE_JS = r"""
() => {
  function rgbStrToHex(str) {
    if (!str) return null;
    const m = str.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)/i);
    if (!m) return null;
    const a = m[4] !== undefined ? parseFloat(m[4]) : 1;
    if (a < 0.25) return null;
    const hex = (n) => Number(n).toString(16).padStart(2, '0');
    return '#' + hex(m[1]) + hex(m[2]) + hex(m[3]);
  }
  function hexToRgb(h) {
    return [parseInt(h.slice(1,3),16), parseInt(h.slice(3,5),16), parseInt(h.slice(5,7),16)];
  }
  function sat(h) {
    const [r,g,b] = hexToRgb(h).map(v => v / 255);
    const mx = Math.max(r,g,b), mn = Math.min(r,g,b);
    return mx === 0 ? 0 : (mx - mn) / mx;
  }
  function lum(h) {
    const [r,g,b] = hexToRgb(h).map(v => {
      const x = v / 255;
      return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  function dist(h1, h2) {
    const a = hexToRgb(h1), b = hexToRgb(h2);
    return Math.hypot(a[0]-b[0], a[1]-b[1], a[2]-b[2]) / 441.67;
  }
  function primaryFont(el) {
    if (!el) return null;
    const ff = getComputedStyle(el).fontFamily || '';
    for (const part of ff.split(',')) {
      const clean = part.trim().replace(/^["']|["']$/g, '').trim();
      if (clean && !/^(sans-serif|serif|monospace|system-ui|ui-sans-serif|-apple-system|blinkmacsystemfont)$/i.test(clean)) {
        return clean;
      }
    }
    return null;
  }

  // 1. Background: body -> html -> largest viewport container
  let background = rgbStrToHex(getComputedStyle(document.body).backgroundColor)
    || rgbStrToHex(getComputedStyle(document.documentElement).backgroundColor);
  if (!background) {
    for (const el of document.querySelectorAll('main, #__next, #app, #root, section, div')) {
      const r = el.getBoundingClientRect();
      if (r.width >= window.innerWidth * 0.85 && r.height >= 400) {
        const c = rgbStrToHex(getComputedStyle(el).backgroundColor);
        if (c) { background = c; break; }
      }
    }
  }
  background = background || '#ffffff';

  // 2. Text & Headings
  const h1 = document.querySelector('main h1, h1, header h1, h2');
  const pEl = document.querySelector('main p, article p, section p, p');
  const text = rgbStrToHex(getComputedStyle(h1 || document.body).color)
    || rgbStrToHex(getComputedStyle(document.body).color)
    || (lum(background) < 0.2 ? '#ffffff' : '#111111');

  let mutedText = null;
  const mutedVotes = new Map();
  for (const el of document.querySelectorAll('p, small, span, figcaption, [class*="muted"], [class*="sub"]')) {
    const r = el.getBoundingClientRect();
    if (r.width < 40 || r.height < 10 || r.top > 2400) continue;
    const c = rgbStrToHex(getComputedStyle(el).color);
    if (!c || dist(c, background) < 0.08 || dist(c, text) < 0.08) continue;
    if (sat(c) < 0.35) mutedVotes.set(c, (mutedVotes.get(c) || 0) + 1);
  }
  if (mutedVotes.size > 0) {
    mutedText = [...mutedVotes.entries()].sort((a,b) => b[1] - a[1])[0][0];
  }

  // 3. Surface (cards / elevated containers distinct from background)
  const surfVotes = new Map();
  for (const el of document.querySelectorAll('header, nav, section, article, [class*="card"], [class*="panel"], [class*="box"]')) {
    const r = el.getBoundingClientRect();
    if (r.width < 120 || r.height < 48 || r.top > 2600) continue;
    const c = rgbStrToHex(getComputedStyle(el).backgroundColor);
    if (!c) continue;
    const d = dist(c, background);
    if (d > 0.02 && d < 0.35 && sat(c) < 0.35) {
      surfVotes.set(c, (surfVotes.get(c) || 0) + Math.min(r.width * r.height / 50000, 5));
    }
  }
  const surface = surfVotes.size > 0 ? [...surfVotes.entries()].sort((a,b) => b[1] - a[1])[0][0] : null;

  // 4. Primary & Secondary Brand Accent (visible CTAs, links, header buttons, SVG logos, theme-color)
  const accentVotes = new Map();
  const addAccent = (c, w) => {
    if (!c) return;
    if (dist(c, background) < 0.1) return;
    const s = sat(c);
    if (s < 0.18) return; // skip neutral grays/white/black
    accentVotes.set(c, (accentVotes.get(c) || 0) + w * (0.6 + s));
  };

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme && metaTheme.content) {
    const d = document.createElement('div');
    d.style.color = metaTheme.content;
    document.body.appendChild(d);
    addAccent(rgbStrToHex(getComputedStyle(d).color), 5.0);
    d.remove();
  }

  for (const el of document.querySelectorAll('button, a, input[type="submit"], [role="button"]')) {
    const r = el.getBoundingClientRect();
    if (r.width < 40 || r.height < 20 || r.width > 600 || r.top < 0 || r.top > 1800) continue;
    const cs = getComputedStyle(el);
    const cls = (el.className || '').toString();
    if (/error|danger|alert|warn|cookie|close/i.test(cls)) continue;
    const bg = rgbStrToHex(cs.backgroundColor);
    const fg = rgbStrToHex(cs.color);
    const isHero = r.top < 900 ? 1.8 : 1.0;
    const isBtn = el.tagName === 'BUTTON' || /btn|cta|primary|action/i.test(cls) ? 2.5 : 1.0;
    if (bg) addAccent(bg, isHero * isBtn * 2.0);
    else if (fg) addAccent(fg, isHero * 0.7);
  }

  for (const svg of document.querySelectorAll('header svg, nav svg')) {
    const r = svg.getBoundingClientRect();
    if (r.width < 12 || r.width > 300 || r.top > 300) continue;
    for (const shape of svg.querySelectorAll('path, rect, circle, polygon')) {
      const f = rgbStrToHex(getComputedStyle(shape).fill);
      if (f) addAccent(f, 2.2);
    }
  }

  const rankedAccents = [...accentVotes.entries()].sort((a,b) => b[1] - a[1]);
  const primary = rankedAccents.length > 0 ? rankedAccents[0][0] : null;
  let secondary = null;
  for (const [hex] of rankedAccents.slice(1)) {
    if (primary && dist(hex, primary) > 0.16) {
      secondary = hex;
      break;
    }
  }

  // 5. Fonts
  const headingFont = primaryFont(h1);
  const bodyFont = primaryFont(pEl) || primaryFont(document.body) || headingFont;

  // 6. Logo (header/nav home link img or inline svg -> apple-touch-icon -> icon)
  let logo = null;
  const headerLinks = document.querySelectorAll('header a, nav a, header img, nav img, header svg, nav svg');
  for (const el of headerLinks) {
    const r = el.getBoundingClientRect();
    if (r.width < 16 || r.height < 12 || r.width > 360 || r.top > 240) continue;
    if (el.tagName === 'IMG' && el.src) {
      logo = { kind: 'img', url: el.src };
      break;
    }
    if (el.tagName === 'SVG' || el.tagName === 'svg') {
      const cls = (el.getAttribute('class') || '') + ' ' + (el.getAttribute('aria-label') || '');
      const insideHome = Boolean(el.closest('a[href="/"], a[href="./"]'));
      if (insideHome || /logo|brand/i.test(cls)) {
        logo = { kind: 'inline-svg', url: null };
        break;
      }
    }
  }
  if (!logo) {
    const apple = document.querySelector('link[rel*="apple-touch-icon"]');
    const icon = document.querySelector('link[rel*="icon"]');
    if (apple && apple.href) logo = { kind: 'apple-touch-icon', url: apple.href };
    else if (icon && icon.href) logo = { kind: 'icon', url: icon.href };
  }

  return {
    colors: { primary, secondary, background, surface, text, mutedText },
    fonts: { heading: headingFont, body: bodyFont },
    logo,
  };
}
"""

STYLESHEET_RE = re.compile(r'<link\b[^>]*rel=["\'][^"\']*stylesheet[^"\']*["\'][^>]*>', re.I)
HREF_RE = re.compile(r'href=["\']([^"\']+)["\']', re.I)


def extract_css_urls(html: str, base_url: str, limit: int = 3) -> list[str]:
    urls: list[str] = []
    seen: set[str] = set()
    for m in STYLESHEET_RE.finditer(html):
        hm = HREF_RE.search(m.group(0))
        if not hm:
            continue
        href = hm.group(1).strip()
        if not href or re.search(r"fonts\.(?:googleapis|bunny)\.(?:com|net)", href, re.I):
            continue
        full = urljoin(base_url, href)
        if full.startswith(("http://", "https://")) and full not in seen:
            seen.add(full)
            urls.append(full)
            if len(urls) >= limit:
                break
    return urls


async def fetch_raw_assets(client: httpx.AsyncClient, url: str) -> tuple[str, str, list[str]]:
    r = await client.get(url, follow_redirects=True)
    r.raise_for_status()
    final_url = str(r.url)
    html = r.text[:1_500_000]
    css_urls = extract_css_urls(html, final_url, limit=3)
    sheets: list[str] = []
    for cu in css_urls:
        try:
            cr = await client.get(cu, follow_redirects=True, timeout=6.0)
            if cr.status_code == 200:
                sheets.append(cr.text[:512_000])
        except Exception:
            pass
    return final_url, html, sheets


async def refine_with_vlm(
    provider: str,
    screenshot_png: bytes,
    oracle: dict[str, Any],
    client: httpx.AsyncClient,
) -> dict[str, Any]:
    """Optional VLM refinement for ambiguous primary/secondary colors using Gemini Flash or OpenAI."""
    b64 = base64.b64encode(screenshot_png).decode("ascii")
    prompt = (
        "Inspect this website screenshot and return ONLY compact JSON with exact hex colors "
        '{"primary":"#...","secondary":"#... or null","background":"#...","text":"#..."} '
        f"representing the true brand visual identity. Computed-DOM hint: {json.dumps(oracle['colors'])}."
    )
    try:
        if provider == "gemini" and os.getenv("GEMINI_API_KEY"):
            key = os.environ["GEMINI_API_KEY"]
            resp = await client.post(
                f"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key={key}",
                json={
                    "contents": [
                        {
                            "parts": [
                                {"text": prompt},
                                {"inline_data": {"mime_type": "image/png", "data": b64}},
                            ]
                        }
                    ],
                    "generationConfig": {"responseMimeType": "application/json"},
                },
                timeout=20.0,
            )
            text = resp.json()["candidates"][0]["content"]["parts"][0]["text"]
            parsed = json.loads(text)
            for k in ("primary", "secondary", "background", "text"):
                val = parsed.get(k)
                if isinstance(val, str) and re.fullmatch(r"#[0-9a-fA-F]{6}", val):
                    oracle["colors"][k] = val.lower()
            oracle["vlmRefined"] = True
    except Exception:
        pass
    return oracle


async def crawl_one(
    sem: asyncio.Semaphore,
    browser: Any,
    client: httpx.AsyncClient,
    url: str,
    vlm_provider: str | None,
) -> dict[str, Any] | None:
    async with sem:
        try:
            final_url, html, stylesheets = await fetch_raw_assets(client, url)
        except Exception:
            return None

        context = await browser.new_context(viewport={"width": 1280, "height": 800})
        page = await context.new_page()
        await page.route(
            "**/*",
            lambda route: route.abort()
            if route.request.resource_type in ("media", "websocket", "eventsource")
            else route.continue_(),
        )
        try:
            await page.goto(final_url, wait_until="domcontentloaded", timeout=11_000)
            await page.wait_for_timeout(900)
            oracle = await page.evaluate(ORACLE_JS)
            if vlm_provider:
                shot = await page.screenshot(type="png")
                oracle = await refine_with_vlm(vlm_provider, shot, oracle, client)
            return {
                "url": final_url,
                "html": html,
                "stylesheets": stylesheets,
                "oracle": oracle,
            }
        except Exception:
            return None
        finally:
            await context.close()


async def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--urls", type=Path, default=Path("training/urls.txt"))
    ap.add_argument("--out", type=Path, default=Path("training/data/crawled.jsonl"))
    ap.add_argument("--concurrency", type=int, default=6)
    ap.add_argument("--limit", type=int, default=0, help="0 = crawl all URLs")
    ap.add_argument("--target-saved", type=int, default=0, help="Stop once total saved rows in --out reaches this number (0 = unlimited)")
    ap.add_argument("--vlm-provider", choices=["gemini"], default=None)
    ap.add_argument("--executable-path", type=str, default=None, help="Optional system Chromium binary path")
    args = ap.parse_args()

    args.out.parent.mkdir(parents=True, exist_ok=True)

    def norm_host(u: str) -> str:
        h = re.sub(r"^https?://", "", u.strip()).split("/")[0].lower()
        return h[4:] if h.startswith("www.") else h

    done_urls: set[str] = set()
    if args.out.exists():
        with args.out.open("r", encoding="utf-8") as f:
            for line in f:
                if not line.strip():
                    continue
                try:
                    done_urls.add(norm_host(json.loads(line)["url"]))
                except Exception:
                    pass

    raw_urls = [
        line.strip()
        for line in args.urls.read_text(encoding="utf-8").splitlines()
        if line.strip() and not line.strip().startswith("#")
    ]
    todo = [u for u in raw_urls if norm_host(u) not in done_urls]
    if args.limit > 0:
        todo = todo[: args.limit]

    print(f"Loaded {len(raw_urls)} URLs | already crawled: {len(done_urls)} | remaining: {len(todo)}")
    if not todo:
        return

    sem = asyncio.Semaphore(args.concurrency)
    headers = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36"}

    exec_path = args.executable_path
    if not exec_path:
        for cand in ("chromium", "chromium-browser", "google-chrome", "google-chrome-stable"):
            found = shutil.which(cand)
            if found:
                exec_path = found
                break

    async with httpx.AsyncClient(headers=headers, timeout=12.0) as client:
        async with async_playwright() as p:
            launch_kwargs: dict[str, Any] = {"headless": True}
            if exec_path:
                launch_kwargs["executable_path"] = exec_path
                print(f"Using system browser: {exec_path}")
            browser = await p.chromium.launch(**launch_kwargs)
            tasks = [asyncio.create_task(crawl_one(sem, browser, client, u, args.vlm_provider)) for u in todo]
            saved = 0
            total_saved = len(done_urls)
            with args.out.open("a", encoding="utf-8") as out_f:
                for coro in tqdm(asyncio.as_completed(tasks), total=len(tasks), desc="Crawling"):
                    rec = await coro
                    if rec is not None:
                        out_f.write(json.dumps(rec, ensure_ascii=True) + "\n")
                        out_f.flush()
                        saved += 1
                        total_saved += 1
                        if args.target_saved > 0 and total_saved >= args.target_saved:
                            for t in tasks:
                                if not t.done():
                                    t.cancel()
                            break
            await asyncio.gather(*tasks, return_exceptions=True)
            await browser.close()

    print(f"Done. Saved {saved} new labeled sites (total={total_saved}) -> {args.out}")


if __name__ == "__main__":
    asyncio.run(main())
