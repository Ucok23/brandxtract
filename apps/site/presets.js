export const PRESETS = {
  "dark-devtool": {
    label: "Dark DevTool (Tailwind)",
    url: "https://neonforge.dev",
    html: `<!doctype html>
<html class="bg-slate-950 text-slate-50">
<head>
  <title>NeonForge — Instant Edge Isolates</title>
  <meta name="theme-color" content="#38bdf8" />
  <meta name="description" content="Deploy WebAssembly workloads to 300+ cities with zero cold starts." />
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@700&family=Inter:wght@400;500&family=JetBrains+Mono:wght@500&display=swap" />
  <style>
    :root { --color-bg: #020617; --color-surface: #0f172a; --color-text: #f8fafc; --font-heading: "Space Grotesk", sans-serif; --font-body: "Inter", sans-serif; --font-mono: "JetBrains Mono", monospace; }
    .danger { background: #ef4444; color: #f8fafc; }
  </style>
</head>
<body class="bg-slate-950 text-slate-50">
  <header class="bg-slate-900 border-slate-800">
    <a href="/"><svg class="brand-logo" width="32" height="32" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#38bdf8"/><path d="M9 22L16 8L23 22H18.5L16 16.5L13.5 22H9Z" fill="#020617"/></svg></a>
    <button aria-label="Search"><svg width="18" height="18" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8" stroke="#94a3b8" fill="none"/></svg></button>
  </header>
  <main>
    <h1 class="text-slate-50">Ship global backends in milliseconds.</h1>
    <div class="card bg-slate-900 rounded-2xl border-slate-800">
      <p class="text-slate-400">Deterministic sandboxes with sub-5ms startup and per-request isolation.</p>
      <button class="cta bg-sky-400 text-slate-950 rounded-xl">Start Deploying</button>
      <a class="btn-secondary bg-violet-500 text-slate-50 rounded-xl">Read Docs</a>
    </div>
  </main>
</body>
</html>`,
  },
  "light-saas": {
    label: "Light Fintech SaaS",
    url: "https://kartacloud.io",
    html: `<!doctype html>
<html>
<head>
  <title>KartaCloud — Programmable Billing for Teams</title>
  <meta name="theme-color" content="#4f46e5" />
  <meta property="og:site_name" content="KartaCloud" />
  <meta name="description" content="Automate invoicing, usage metering, and Indonesian tax compliance in one API." />
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@700&family=Inter:wght@400;500&display=swap" />
  <style>
    :root {
      --color-primary: #4f46e5;
      --color-secondary: #06b6d4;
      --color-bg: #ffffff;
      --color-surface: #f8fafc;
      --color-text: #0f172a;
      --color-muted: #64748b;
      --color-error: #dc2626;
      --font-heading: "Plus Jakarta Sans", sans-serif;
      --font-body: "Inter", sans-serif;
      --radius: 12px;
    }
    body { background: var(--color-bg); color: var(--color-text); font-family: var(--font-body); }
    h1, h2 { font-family: var(--font-heading); color: #0f172a; }
    .card { background: #f8fafc; border-radius: 12px; border: 1px solid #e2e8f0; }
    .btn-primary { background: #4f46e5; color: #ffffff; border-radius: 10px; }
  </style>
</head>
<body>
  <header>
    <a href="/"><svg class="logo" width="32" height="32" viewBox="0 0 32 32"><circle cx="16" cy="16" r="15" fill="#4f46e5"/><rect x="10" y="10" width="12" height="12" rx="3" fill="#06b6d4"/></svg></a>
  </header>
  <main>
    <h1>Revenue infrastructure that scales with you.</h1>
    <div class="card"><button class="btn-primary">Create Account</button></div>
  </main>
</body>
</html>`,
  },
  "coffee-umkm": {
    label: "Kopi Nusantara (Editorial)",
    url: "https://kopinusantara.id",
    html: `<!doctype html>
<html>
<head>
  <title>Kopi Nusantara — Single Origin Specialty Roastery</title>
  <meta name="theme-color" content="#b45309" />
  <meta property="og:site_name" content="Kopi Nusantara" />
  <meta name="description" content="Dipanggang segar tiap minggu dari petani Gayo, Toraja, dan Flores." />
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Lora:wght@700&family=DM+Sans:wght@400;500&display=swap" />
  <style>
    :root {
      --brand: #b45309;
      --accent-secondary: #15803d;
      --bg: #faf6f0;
      --surface: #f2eadf;
      --ink: #1c1917;
      --muted: #78716c;
    }
    body { background-color: var(--bg); color: var(--ink); font-family: "DM Sans", sans-serif; }
    h1, h2 { font-family: "Lora", serif; color: #1c1917; }
    .card { background: #f2eadf; border-radius: 18px; }
    .cta { background: #b45309; color: #faf6f0; border-radius: 18px; }
  </style>
</head>
<body>
  <header>
    <a href="/"><svg class="brand-logo" width="32" height="32" viewBox="0 0 32 32"><circle cx="16" cy="16" r="14" fill="#b45309"/><circle cx="16" cy="16" r="6" fill="#faf6f0"/></svg></a>
  </header>
  <main>
    <h1>Seduh pagi tanpa terburu-buru.</h1>
    <div class="card"><button class="cta">Pesan Biji Segar</button></div>
  </main>
</body>
</html>`,
  },
  "acid-studio": {
    label: "Dark Acid Studio (2-Level Vars)",
    url: "https://studio-kilat.co",
    html: `<!doctype html>
<html>
<head>
  <title>Kilat Studio — Motion & Brand Systems</title>
  <meta name="theme-color" content="#a3e635" />
  <meta property="og:site_name" content="Kilat Studio" />
  <meta name="description" content="Sharp visual identities and kinetic design systems for ambitious startups." />
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Syne:wght@700&family=Inter:wght@400;500&display=swap" />
  <style>
    body { background: var(--page-bg); color: var(--page-ink); font-family: "Inter", sans-serif; }
    h1 { font-family: "Syne", sans-serif; color: var(--page-ink); }
    .card { background: var(--card-bg); border-radius: 6px; border: 1px solid #27272a; }
    .cta { background: #a3e635; color: #09090b; border-radius: 6px; }
    .muted { color: #a1a1aa; }
    :root { --zinc-950: #09090b; --zinc-900: #18181b; --zinc-50: #fafafa; --page-bg: var(--zinc-950); --card-bg: var(--zinc-900); --page-ink: var(--zinc-50); }
  </style>
</head>
<body>
  <header>
    <a href="/"><svg class="logo" width="32" height="32" viewBox="0 0 32 32"><polygon points="18,2 6,18 16,18 14,30 26,14 16,14" fill="#a3e635"/></svg></a>
  </header>
  <main>
    <h1>Design systems built for speed.</h1>
    <div class="card"><p class="muted">Jakarta & Singapore.</p><button class="cta">Book a Sprint</button></div>
  </main>
</body>
</html>`,
  },
};
