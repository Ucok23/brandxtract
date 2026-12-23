import { contrastRatio, extractBrand } from "./dist/index.js";
import { PRESETS } from "./presets.js";

const urlForm = document.getElementById("url-form");
const urlInput = document.getElementById("url-input");
const extractBtn = document.getElementById("extract-btn");
const htmlInput = document.getElementById("html-input");
const rawDrawer = document.getElementById("raw-drawer");
const inputTabsEl = document.getElementById("input-tabs");
const sampleChipsEl = document.getElementById("sample-chips");
const liveChipsEl = document.getElementById("live-chips");
const statusBarEl = document.getElementById("status-bar");
const statusTextEl = document.getElementById("status-text");
const statsPill = document.getElementById("stats-pill");
const modeSwitchEl = document.getElementById("mode-switch");
const outTabsEl = document.getElementById("out-tabs");
const swatchesEl = document.getElementById("swatches");
const metaTableEl = document.getElementById("meta-table");
const previewEl = document.getElementById("preview-card");
const previewHostEl = document.getElementById("preview-host");
const previewThemeLbl = document.getElementById("preview-theme-lbl");
const codeOutEl = document.getElementById("code-out");
const copyBtn = document.getElementById("copy-btn");

let currentMode = "gbdt";
let currentTab = "css";
let currentStylesheets = [];
let lastOutputText = "";
let sourceSummary = "snapshot";

// Same-origin Cloudflare Worker (`/__fetch`) on brandextract.rekarta.com and localhost,
// or an explicit `?proxy=<url>` override. Falls back to public CORS relays only if `/__fetch` is absent (404).
const CUSTOM_PROXY = new URLSearchParams(location.search).get("proxy") || "./__fetch";

function escapeHtml(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function normalizeUrl(raw) {
  const s = raw.trim();
  if (!s) return "";
  return /^https?:\/\//i.test(s) ? s : `https://${s}`;
}

function setStatus(kind, msg) {
  statusBarEl.className = `status-line ${kind}`;
  statusTextEl.textContent = msg;
}

function findPresetByUrl(u) {
  const clean = normalizeUrl(u).replace(/\/$/, "").toLowerCase();
  for (const [key, p] of Object.entries(PRESETS)) {
    if (p.url.replace(/\/$/, "").toLowerCase() === clean) return { key, ...p };
  }
  return null;
}

async function fetchViaStructuredProxy(proxyBase, targetUrl, timeoutMs = 12000) {
  const sep = proxyBase.includes("?") ? "&" : "?";
  const res = await fetch(`${proxyBase}${sep}url=${encodeURIComponent(targetUrl)}`, {
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`Proxy HTTP ${res.status}`);
  const data = await res.json();
  if (!data || typeof data.html !== "string") throw new Error(data?.error || "Empty response");
  return {
    finalUrl: data.finalUrl || targetUrl,
    html: data.html.slice(0, 1_500_000),
    stylesheets: Array.isArray(data.stylesheets) ? data.stylesheets : [],
  };
}

async function fetchViaCorsFallback(targetUrl, timeoutMs = 10000) {
  const relays = [
    async (u) => {
      const r = await fetch(`https://corsproxy.io/?url=${encodeURIComponent(u)}`, {
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.text();
    },
    async (u) => {
      const r = await fetch(`https://api.allorigins.win/get?url=${encodeURIComponent(u)}`, {
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j = await r.json();
      return j?.contents || "";
    },
    async (u) => {
      const r = await fetch(`https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(u)}`, {
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.text();
    },
  ];
  let lastErr = new Error("CORS relay blocked");
  for (const run of relays) {
    try {
      const text = await run(targetUrl);
      if (text && text.length > 80) return text;
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr;
}

function findStylesheetUrls(html, baseUrl, limit = 2) {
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
      if (!seen.has(resolved) && /^https?:\/\//i.test(resolved)) {
        seen.add(resolved);
        urls.push(resolved);
      }
    } catch {
      // ignore invalid URL
    }
  }
  return urls;
}

function highlightChip(presetKey, liveUrl) {
  sampleChipsEl.querySelectorAll("button").forEach((b) => {
    b.classList.toggle("active", Boolean(presetKey && b.dataset.preset === presetKey));
  });
  liveChipsEl.querySelectorAll("button").forEach((b) => {
    b.classList.toggle(
      "active",
      Boolean(liveUrl && b.dataset.liveUrl.replace(/\/$/, "") === liveUrl.replace(/\/$/, "")),
    );
  });
}

async function handleExtractUrl(rawUrl) {
  const url = normalizeUrl(rawUrl);
  if (!url) return;
  urlInput.value = url;

  const preset = findPresetByUrl(url);
  if (preset) {
    currentStylesheets = [];
    htmlInput.value = preset.html;
    sourceSummary = "snapshot";
    setStatus("ok", `Loaded built-in snapshot (${url})`);
    highlightChip(preset.key, null);
    render();
    return;
  }

  extractBtn.disabled = true;
  extractBtn.textContent = "Fetching…";
  highlightChip(null, url);
  setStatus("", `Fetching HTML + stylesheets for ${url}…`);

  const tFetch0 = performance.now();
  try {
    let html = "";
    let sheets = [];
    let finalUrl = url;

    if (CUSTOM_PROXY) {
      try {
        const res = await fetchViaStructuredProxy(CUSTOM_PROXY, url, 12000);
        html = res.html;
        sheets = res.stylesheets;
        finalUrl = res.finalUrl;
      } catch (proxyErr) {
        // Fall back to public relays only if same-origin `/__fetch` doesn't exist (static-only host)
        if (CUSTOM_PROXY === "./__fetch" && String(proxyErr).includes("404")) {
          html = (await fetchViaCorsFallback(url, 10000)).slice(0, 1_200_000);
        } else {
          throw proxyErr;
        }
      }
    } else {
      html = (await fetchViaCorsFallback(url, 10000)).slice(0, 1_200_000);
    }

    if (!sheets.length && html) {
      const cssUrls = findStylesheetUrls(html, finalUrl, 2);
      if (cssUrls.length && CUSTOM_PROXY !== "./__fetch") {
        sheets = (
          await Promise.all(
            cssUrls.map((cu) =>
              fetchViaCorsFallback(cu, 5000)
                .then((t) => t.slice(0, 400_000))
                .catch(() => ""),
            ),
          )
        ).filter(Boolean);
      }
    }

    const fetchMs = Math.round(performance.now() - tFetch0);
    urlInput.value = finalUrl;
    htmlInput.value = html;
    currentStylesheets = sheets;
    const totalKB = ((html.length + sheets.reduce((a, s) => a + s.length, 0)) / 1024).toFixed(1);
    sourceSummary = `${totalKB} KB · ${sheets.length} CSS`;
    setStatus("ok", `Fetched ${finalUrl} in ${fetchMs} ms — extracted locally in browser`);
    render();
  } catch (e) {
    setStatus(
      "err",
      `Browser fetch blocked for ${url} (${e instanceof Error ? e.message : "CORS"}). Run \`node scripts/serve-demo.mjs\` locally, pass ?proxy=<worker>, or use "Paste HTML / CSS".`,
    );
  } finally {
    extractBtn.disabled = false;
    extractBtn.textContent = "Extract";
  }
}

function render() {
  const url = normalizeUrl(urlInput.value);
  const brand = extractBrand(htmlInput.value, {
    url: url || undefined,
    stylesheets: currentStylesheets,
    mode: currentMode,
  });

  statsPill.textContent = `CPU ${brand.meta.latencyMs.toFixed(2)} ms · ${brand.meta.candidateCounts.colors} colors · ${sourceSummary}`;
  previewThemeLbl.textContent = `${brand.theme} theme`;
  try {
    previewHostEl.textContent = url ? new URL(url).hostname : "preview";
  } catch {
    previewHostEl.textContent = "preview";
  }

  const bgRgb = brand.colors.background?.rgb ?? [255, 255, 255];
  const roles = [
    ["primary", brand.colors.primary],
    ["secondary", brand.colors.secondary],
    ["background", brand.colors.background],
    ["surface", brand.colors.surface],
    ["text", brand.colors.text],
    ["mutedText", brand.colors.mutedText],
  ];

  swatchesEl.innerHTML = roles
    .map(([label, c]) => {
      if (!c) {
        return `<div class="swatch"><div class="swatch-chip" style="background:repeating-linear-gradient(45deg,#f4f3ef,#f4f3ef 5px,#e4e3dc 5px,#e4e3dc 10px)"></div><div class="swatch-body"><div class="swatch-role">${label}</div><div class="swatch-hex">—</div><div class="swatch-sub">none</div></div></div>`;
      }
      const cr = contrastRatio(c.rgb, bgRgb).toFixed(1);
      return `<div class="swatch">
        <div class="swatch-chip" style="background:${c.hex}"></div>
        <div class="swatch-body">
          <div class="swatch-role">${label} · ${(c.confidence * 100).toFixed(0)}%</div>
          <div class="swatch-hex">${c.hex}</div>
          <div class="swatch-sub">${cr}:1 vs bg · L=${c.oklch[0].toFixed(2)}</div>
        </div>
      </div>`;
    })
    .join("");

  const metaRows = [
    ["Site", brand.meta.name ?? "—"],
    ["Heading font", brand.fonts.heading ? `${brand.fonts.heading.family} (${brand.fonts.heading.source})` : "—"],
    ["Body font", brand.fonts.body ? `${brand.fonts.body.family} (${brand.fonts.body.source})` : "—"],
    ["Mono font", brand.fonts.mono ? brand.fonts.mono.family : "—"],
    ["Border radius", brand.radius !== null ? `${brand.radius}px` : "—"],
    ["Logo", brand.logo ? `${brand.logo.kind} (${(brand.logo.confidence * 100).toFixed(0)}%)` : "—"],
  ];
  metaTableEl.innerHTML = metaRows
    .map(([k, v]) => `<tr><td>${k}</td><td>${escapeHtml(v)}</td></tr>`)
    .join("");

  const bg = brand.colors.background?.hex ?? "#ffffff";
  const surface = brand.colors.surface?.hex ?? bg;
  const text = brand.colors.text?.hex ?? "#111111";
  const muted = brand.colors.mutedText?.hex ?? text;
  const primary = brand.colors.primary?.hex ?? "#111111";
  const secondary = brand.colors.secondary?.hex ?? primary;
  const radius = Math.min(18, brand.radius ?? 8);
  const btnText =
    contrastRatio(brand.colors.primary?.rgb ?? [17, 17, 17], [255, 255, 255]) >= 4.2
      ? "#ffffff"
      : "#111111";

  const logoMarkup = brand.logo?.svg
    ? brand.logo.svg
    : brand.logo?.url
      ? `<img src="${escapeHtml(brand.logo.url)}" alt="logo" />`
      : `<span style="display:inline-block;width:20px;height:20px;border-radius:4px;background:${primary}"></span>`;

  previewEl.style.background = bg;
  previewEl.style.color = text;
  previewEl.innerHTML = `
    <div class="preview-top">
      <div class="preview-logo">${logoMarkup}<span>${escapeHtml(brand.meta.name ?? "Brand")}</span></div>
      <span style="font-size:11px;font-family:var(--mono);padding:3px 8px;border-radius:${Math.min(radius, 999)}px;background:${surface};color:${primary};border:1px solid ${primary}44">${brand.theme}</span>
    </div>
    <div style="background:${surface};padding:18px;border-radius:${radius}px;border:1px solid ${text}18">
      <div style="font-size:20px;font-weight:700;line-height:1.25;margin-bottom:6px">${escapeHtml(brand.meta.name ?? "Brand Preview")}</div>
      <div style="font-size:13.5px;color:${muted};line-height:1.5">${escapeHtml(brand.meta.tagline ?? "Design tokens extracted locally from raw HTML and CSS.")}</div>
    </div>
    <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
      <div style="display:flex;gap:8px;align-items:center">
        <span style="padding:7px 14px;border-radius:${radius}px;background:${primary};color:${btnText};font-size:12.5px;font-weight:600">Primary action</span>
        <span style="padding:7px 12px;border-radius:${radius}px;background:${surface};color:${text};border:1px solid ${text}22;font-size:12.5px">Secondary</span>
      </div>
      <span style="font-size:11px;font-family:var(--mono);color:${secondary}">accent ${secondary}</span>
    </div>
  `;

  if (currentTab === "css") {
    lastOutputText = `:root {\n${Object.entries(brand.cssVars)
      .map(([k, v]) => `  ${k}: ${v};`)
      .join("\n")}\n}`;
  } else {
    const compact = {
      ...brand,
      logo: brand.logo ? { ...brand.logo, svg: brand.logo.svg ? "<svg ... />" : null } : null,
    };
    lastOutputText = JSON.stringify(compact, null, 2);
  }
  codeOutEl.textContent = lastOutputText;
}

for (const [key, preset] of Object.entries(PRESETS)) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "sample-btn";
  btn.dataset.preset = key;
  btn.textContent = preset.url.replace(/^https?:\/\//, "");
  btn.addEventListener("click", () => handleExtractUrl(preset.url));
  sampleChipsEl.appendChild(btn);
}

liveChipsEl.querySelectorAll("button[data-live-url]").forEach((btn) => {
  btn.addEventListener("click", () => handleExtractUrl(btn.dataset.liveUrl));
});

urlForm.addEventListener("submit", (e) => {
  e.preventDefault();
  handleExtractUrl(urlInput.value);
});

inputTabsEl.querySelectorAll("button").forEach((btn) => {
  btn.addEventListener("click", () => {
    inputTabsEl.querySelectorAll("button").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    rawDrawer.classList.toggle("open", btn.dataset.inputTab === "html");
  });
});

htmlInput.addEventListener("input", () => {
  currentStylesheets = [];
  sourceSummary = "raw HTML";
  setStatus("ok", "Extracted live from pasted HTML/CSS");
  highlightChip(null, null);
  render();
});

modeSwitchEl.querySelectorAll("button").forEach((btn) => {
  btn.addEventListener("click", () => {
    modeSwitchEl.querySelectorAll("button").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    currentMode = btn.dataset.mode;
    render();
  });
});

outTabsEl.querySelectorAll("button").forEach((btn) => {
  btn.addEventListener("click", () => {
    outTabsEl.querySelectorAll("button").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    currentTab = btn.dataset.tab;
    render();
  });
});

copyBtn.addEventListener("click", async () => {
  await navigator.clipboard.writeText(lastOutputText);
  copyBtn.textContent = "Copied";
  setTimeout(() => (copyBtn.textContent = "Copy"), 1200);
});

handleExtractUrl(PRESETS["dark-devtool"].url);
