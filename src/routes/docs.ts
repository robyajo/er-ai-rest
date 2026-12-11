import { Hono } from 'hono';

export const docsRouter = new Hono();

const openApiSpec = {
  openapi: '3.1.0',
  info: {
    title: 'Er AI Rest API',
    version: '1.7.0',
    description:
      'REST & OpenAI-compatible AI Gateway for Google Antigravity CLI (agy), llama.cpp (local GGUF), 9Router/OpenRouter Free Combo, and optional Hermes Memory/Agent persisted in Neon Postgres.',
  },
  servers: [
    { url: 'https://er-ai-api.mooo.com', description: 'Production VPS' },
    { url: 'http://localhost:8060', description: 'Local Development' },
  ],
  components: {
    securitySchemes: {
      BearerAuth: {
        type: 'http',
        scheme: 'bearer',
        description: 'API_KEY (Master), AGY_API_KEY (Cloud), or LLAMA_API_KEY (Local)',
      },
    },
  },
  security: [{ BearerAuth: [] }],
  paths: {
    '/': { get: { summary: 'Service info & route directory', security: [], tags: ['System'] } },
    '/health': { get: { summary: 'Health check (providers & Neon Postgres)', security: [], tags: ['System'] } },
    '/docs': { get: { summary: 'Interactive HTML documentation page', security: [], tags: ['System'] } },
    '/openapi.json': { get: { summary: 'OpenAPI 3.1 JSON specification', security: [], tags: ['System'] } },
    '/models': { get: { summary: 'Unified model list', tags: ['Unified Gateway'] } },
    '/v1/models': { get: { summary: 'OpenAI-compatible model list', tags: ['Unified Gateway'] } },
    '/api/models': { get: { summary: 'Detailed model breakdown by engine', tags: ['Unified Gateway'] } },
    '/api/chat': {
      post: {
        summary: 'Unified direct chat API (supports optional Hermes memory & conversation_id)',
        tags: ['Unified Gateway'],
      },
    },
    '/v1/chat/completions': {
      post: {
        summary: 'OpenAI-compatible chat completions (auto-routes AGY / llama.cpp / Hermes)',
        tags: ['Unified Gateway'],
      },
    },
    '/v1/completions': { post: { summary: 'OpenAI-compatible text completions', tags: ['Unified Gateway'] } },
    '/completion': { post: { summary: 'Native llama.cpp completion proxy', tags: ['Unified Gateway'] } },
    '/api/config/hermes': {
      get: { summary: 'Get Hermes integration config stored in Neon Postgres', tags: ['Hermes & Memory'] },
      put: { summary: 'Update Hermes integration config in Neon Postgres', tags: ['Hermes & Memory'] },
      patch: { summary: 'Partially update Hermes integration config in Neon Postgres', tags: ['Hermes & Memory'] },
    },
    '/agy/models': { get: { summary: 'Antigravity live model discovery', tags: ['Antigravity'] } },
    '/agy/v1/models': { get: { summary: 'Antigravity OpenAI model list', tags: ['Antigravity'] } },
    '/agy/api/chat': { post: { summary: 'Antigravity native chat', tags: ['Antigravity'] } },
    '/agy/v1/chat/completions': { post: { summary: 'Antigravity OpenAI chat completions', tags: ['Antigravity'] } },
    '/llama/status': { get: { summary: 'llama.cpp server & local GGUF status', tags: ['llama.cpp'] } },
    '/llama/models': { get: { summary: 'llama.cpp dynamic models', tags: ['llama.cpp'] } },
    '/llama/v1/models': { get: { summary: 'llama.cpp OpenAI model list', tags: ['llama.cpp'] } },
    '/llama/props': { get: { summary: 'llama-server props', tags: ['llama.cpp'] } },
    '/llama/slots': { get: { summary: 'llama-server slots', tags: ['llama.cpp'] } },
    '/llama/api/chat': { post: { summary: 'llama.cpp native chat', tags: ['llama.cpp'] } },
    '/llama/v1/chat/completions': { post: { summary: 'llama.cpp OpenAI chat completions', tags: ['llama.cpp'] } },
    '/llama/v1/completions': { post: { summary: 'llama.cpp OpenAI text completions', tags: ['llama.cpp'] } },
    '/llama/completion': { post: { summary: 'llama.cpp native completion', tags: ['llama.cpp'] } },
    '/hermes/status': { get: { summary: 'Hermes local detection & Neon DB health', tags: ['Hermes & Memory'] } },
    '/hermes/config': {
      get: { summary: 'Read Hermes config from Neon Postgres', tags: ['Hermes & Memory'] },
      put: { summary: 'Update Hermes config in Neon Postgres', tags: ['Hermes & Memory'] },
      patch: { summary: 'Partially update Hermes config in Neon Postgres', tags: ['Hermes & Memory'] },
    },
    '/hermes/config/reset': { post: { summary: 'Reset Hermes config to defaults', tags: ['Hermes & Memory'] } },
    '/hermes/memory': {
      get: { summary: 'Inspect active Hermes memory (USER.md & MEMORY.md / Neon snapshot)', tags: ['Hermes & Memory'] },
      put: { summary: 'Update memory snapshot in Neon Postgres', tags: ['Hermes & Memory'] },
    },
    '/hermes/memory/sync': { post: { summary: 'Sync local ~/.hermes/memories/* to Neon Postgres', tags: ['Hermes & Memory'] } },
    '/hermes/sessions': { get: { summary: 'List stored conversation sessions', tags: ['Hermes & Memory'] } },
    '/hermes/sessions/{id}': {
      get: { summary: 'Get conversation session & messages', tags: ['Hermes & Memory'] },
      delete: { summary: 'Delete conversation session', tags: ['Hermes & Memory'] },
    },
    '/hermes/cache/clear': { post: { summary: 'Clear in-memory response cache', tags: ['Hermes & Memory'] } },
    '/hermes/models': { get: { summary: 'Hermes model list (when hermes_provider_enabled)', tags: ['Hermes & Memory'] } },
    '/hermes/v1/models': { get: { summary: 'Hermes OpenAI model list', tags: ['Hermes & Memory'] } },
    '/hermes/api/chat': { post: { summary: 'Direct Hermes Agent chat', tags: ['Hermes & Memory'] } },
    '/hermes/v1/chat/completions': { post: { summary: 'OpenAI-compatible Hermes Agent chat completions', tags: ['Hermes & Memory'] } },
    '/router/status': { get: { summary: '9Router & OpenRouter free-combo sync status', tags: ['Free Router'] } },
    '/router/models': { get: { summary: 'Live discovered free models and combo list', tags: ['Free Router'] } },
    '/router/v1/models': { get: { summary: 'OpenAI-compatible 9Router & OpenRouter free models', tags: ['Free Router'] } },
    '/router/sync': { post: { summary: 'Force live refresh & combo sync from OpenRouter and 9Router', tags: ['Free Router'] } },
    '/router/api/chat': { post: { summary: 'Native chat via 9Router/OpenRouter free combo', tags: ['Free Router'] } },
    '/router/v1/chat/completions': { post: { summary: 'OpenAI Chat Completions via 9Router/OpenRouter free combo', tags: ['Free Router'] } },
  },
};

const docsHtml = `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Er AI Rest — Dokumentasi API & Kontrol Hermes</title>
  <style>
    :root {
      --bg: #020617;
      --card: #0f172a;
      --card2: #0b1222;
      --border: #1e293b;
      --text: #e2e8f0;
      --muted: #94a3b8;
      --accent: #22c55e;
      --accent-dim: rgba(34, 197, 94, 0.12);
      --blue: #38bdf8;
      --amber: #f59e0b;
      --rose: #fb7185;
      --purple: #a78bfa;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.55;
    }
    a { color: var(--blue); text-decoration: none; }
    a:hover { text-decoration: underline; }
    code, pre { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }
    header {
      position: sticky;
      top: 0;
      z-index: 20;
      background: rgba(15, 23, 42, 0.9);
      backdrop-filter: blur(8px);
      border-bottom: 1px solid var(--border);
      padding: 14px 24px;
    }
    .wrap { max-width: 1180px; margin: 0 auto; }
    .header-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    .brand { display: flex; align-items: center; gap: 12px; }
    .logo {
      width: 38px; height: 38px; border-radius: 10px;
      background: linear-gradient(135deg, #16a34a, #38bdf8);
      display: grid; place-items: center; font-weight: 800; color: #020617;
    }
    .badge {
      font-size: 11px; padding: 2px 8px; border-radius: 999px;
      background: var(--accent-dim); color: var(--accent); border: 1px solid rgba(34,197,94,0.3);
    }
    .auth-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    input[type="text"], input[type="password"], input[type="number"], select, textarea {
      background: var(--bg);
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 7px 10px;
      font-size: 13px;
    }
    input:focus, select:focus, textarea:focus { outline: none; border-color: var(--accent); }
    button {
      cursor: pointer;
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 7px 12px;
      font-size: 12px;
      font-weight: 600;
      background: #1e293b;
      color: var(--text);
      transition: opacity 0.15s, border-color 0.15s;
    }
    button:hover { border-color: var(--accent); }
    button.primary { background: #16a34a; border-color: #16a34a; color: #fff; }
    button.primary:hover { opacity: 0.92; }
    main { padding: 24px; }
    .layout { display: grid; grid-template-columns: 240px 1fr; gap: 24px; align-items: start; }
    @media (max-width: 900px) { .layout { grid-template-columns: 1fr; } }
    nav.sidebar {
      position: sticky; top: 82px;
      background: var(--card); border: 1px solid var(--border); border-radius: 14px; padding: 14px;
    }
    nav.sidebar h3 { margin: 0 0 10px; font-size: 12px; text-transform: uppercase; color: var(--muted); letter-spacing: 0.05em; }
    nav.sidebar a {
      display: block; padding: 6px 10px; border-radius: 8px; color: var(--text); font-size: 13px; margin-bottom: 2px;
    }
    nav.sidebar a:hover { background: var(--bg); text-decoration: none; color: var(--accent); }
    section.card {
      background: var(--card); border: 1px solid var(--border); border-radius: 14px; padding: 20px; margin-bottom: 20px;
    }
    h2 { margin: 0 0 8px; font-size: 18px; }
    p.sub { margin: 0 0 14px; color: var(--muted); font-size: 13px; }
    .grid-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 12px; }
    .grid-3 { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; }
    .pill {
      display: inline-block; font-size: 11px; font-weight: 700; padding: 2px 7px; border-radius: 6px;
      font-family: ui-monospace, monospace;
    }
    .GET { background: rgba(56,189,248,0.14); color: var(--blue); }
    .POST { background: rgba(34,197,94,0.14); color: var(--accent); }
    .PUT, .PATCH { background: rgba(245,158,11,0.14); color: var(--amber); }
    .DELETE { background: rgba(251,113,133,0.14); color: var(--rose); }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { text-align: left; padding: 9px 10px; border-bottom: 1px solid var(--border); vertical-align: top; }
    th { color: var(--muted); font-size: 11px; text-transform: uppercase; }
    pre {
      background: var(--bg); border: 1px solid var(--border); border-radius: 10px;
      padding: 12px; overflow-x: auto; font-size: 12px; color: #cbd5e1; margin: 10px 0 0;
    }
    .field { display: flex; flex-direction: column; gap: 5px; font-size: 12px; }
    .field label { color: var(--muted); font-weight: 600; }
    .toggle {
      display: flex; align-items: center; justify-content: space-between;
      background: var(--bg); border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; font-size: 13px;
    }
    .status-box {
      padding: 10px 12px; border-radius: 10px; background: var(--bg); border: 1px solid var(--border); font-size: 12px;
    }
    .ok { color: var(--accent); }
    .err { color: var(--rose); }
  </style>
</head>
<body>
  <header>
    <div class="wrap header-row">
      <div class="brand">
        <div class="logo">AI</div>
        <div>
          <div style="font-weight:700;font-size:15px;">
            Er AI Rest <span class="badge">v1.6.0 Docs</span>
          </div>
          <div style="font-size:12px;color:var(--muted);">Antigravity CLI + llama.cpp + Hermes Memory (Neon Postgres)</div>
        </div>
      </div>
      <div class="auth-bar">
        <input type="password" id="apiKeyInput" placeholder="Masukkan Bearer API Key untuk uji live..." style="width:260px;" />
        <button onclick="saveApiKey()">Simpan Key</button>
        <button class="primary" onclick="loadLiveStatus()">Cek Status &amp; Model</button>
        <a href="/openapi.json" target="_blank" style="font-size:12px;padding:6px 10px;border:1px solid var(--border);border-radius:8px;color:var(--text);">OpenAPI JSON</a>
      </div>
    </div>
  </header>

  <main class="wrap">
    <div class="layout">
      <nav class="sidebar">
        <h3>Navigasi</h3>
        <a href="#overview">1. Ringkasan &amp; Base URL</a>
        <a href="#models">2. Daftar Model Live</a>
        <a href="#hermes-panel">3. Kontrol Hermes &amp; Neon DB</a>
        <a href="#endpoints-unified">4. Endpoint Unified Gateway</a>
        <a href="#endpoints-agy">5. Endpoint Antigravity (/agy)</a>
        <a href="#endpoints-llama">6. Endpoint llama.cpp (/llama)</a>
        <a href="#endpoints-hermes">7. Endpoint Hermes (/hermes)</a>
        <a href="#endpoints-router">8. Endpoint Free Router (/router)</a>
        <a href="#examples">9. Contoh Kode &amp; Header</a>
      </nav>

      <div>
        <section id="overview" class="card">
          <h2>1. Ringkasan &amp; Base URL</h2>
          <p class="sub">Gateway REST dan OpenAI-compatible multi-engine dengan pemisahan hak akses token serta memori Hermes opsional di Neon Postgres.</p>
          <div class="grid-3">
            <div class="status-box">
              <div style="color:var(--muted);font-size:11px;">UNIFIED GATEWAY</div>
              <code>/v1/chat/completions</code><br/><code>/api/chat</code>
            </div>
            <div class="status-box">
              <div style="color:var(--muted);font-size:11px;">ANTIGRAVITY CLOUD</div>
              <code>/agy/v1/chat/completions</code><br/><code>/agy/v1/models</code>
            </div>
            <div class="status-box">
              <div style="color:var(--muted);font-size:11px;">LLAMA.CPP LOKAL</div>
              <code>/llama/v1/chat/completions</code><br/><code>/llama/v1/completions</code>
            </div>
          </div>
          <div id="liveHealthBox" class="status-box" style="margin-top:12px;">
            Klik <strong>Cek Status &amp; Model</strong> atau masukkan API Key untuk memuat status database Neon, Hermes, dan daftar model live.
          </div>
        </section>

        <section id="models" class="card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
            <div>
              <h2>2. Daftar Model Live</h2>
              <p class="sub" style="margin-bottom:0;">Menggabungkan model Antigravity (termasuk Gemini 4 Hydrogen), llama.cpp lokal, dan Hermes (jika diaktifkan).</p>
            </div>
            <div style="display:flex;gap:8px;">
              <button onclick="loadModels(false)">Muat Model</button>
              <button onclick="loadModels(true)">Refresh Live (?fresh=true)</button>
            </div>
          </div>
          <div id="modelsContainer" style="margin-top:12px;">
            <div class="status-box">Masukkan API Key di kanan atas lalu klik <strong>Muat Model</strong>.</div>
          </div>
        </section>

        <section id="hermes-panel" class="card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
            <div>
              <h2>3. Pengaturan Hermes &amp; Memori (Tersimpan di Neon Postgres)</h2>
              <p class="sub" style="margin-bottom:0;">Sifatnya opsional: aktifkan atau nonaktifkan kapan saja lewat panel ini atau API <code>PUT /hermes/config</code>.</p>
            </div>
            <div style="display:flex;gap:8px;">
              <button onclick="loadHermesConfig()">Muat Config</button>
              <button onclick="syncHermesMemory()">Sync Memori Lokal → Neon</button>
              <button class="primary" onclick="saveHermesConfig()">Simpan ke Neon DB</button>
            </div>
          </div>

          <div class="grid-2" style="margin-top:14px;">
            <label class="toggle"><span>Aktifkan Integrasi Hermes (<code>enabled</code>)</span><input type="checkbox" id="cfgEnabled" /></label>
            <label class="toggle"><span>Injeksi Memori Profil &amp; Sistem (<code>memory_enabled</code>)</span><input type="checkbox" id="cfgMemoryEnabled" /></label>
            <label class="toggle"><span>Ingat Riwayat Percakapan DB (<code>conversation_memory_enabled</code>)</span><input type="checkbox" id="cfgConvMemory" /></label>
            <label class="toggle"><span>Cache Respons Cepat (<code>response_cache_enabled</code>)</span><input type="checkbox" id="cfgCacheEnabled" /></label>
            <label class="toggle"><span>Aktifkan Provider Hermes Langsung (<code>hermes_provider_enabled</code>)</span><input type="checkbox" id="cfgProviderEnabled" /></label>
            <label class="toggle"><span>Auto-Sync File Memori Hermes (<code>auto_sync_hermes_memory</code>)</span><input type="checkbox" id="cfgAutoSync" /></label>
          </div>

          <div class="grid-3" style="margin-top:12px;">
            <div class="field">
              <label>Sumber Memori (<code>memory_source</code>)</label>
              <select id="cfgMemorySource">
                <option value="hybrid">hybrid (File Lokal + Neon DB)</option>
                <option value="hermes_files">hermes_files (USER.md &amp; MEMORY.md)</option>
                <option value="neon_db">neon_db (Snapshot Neon Postgres)</option>
              </select>
            </div>
            <div class="field">
              <label>Maks. Riwayat Chat (<code>max_history_messages</code>)</label>
              <input type="number" id="cfgMaxHistory" value="10" min="0" max="100" />
            </div>
            <div class="field">
              <label>Batas Karakter Memori (<code>memory_max_chars</code>)</label>
              <input type="number" id="cfgMemoryChars" value="2200" min="0" max="20000" />
            </div>
            <div class="field">
              <label>TTL Cache Detik (<code>response_cache_ttl_seconds</code>)</label>
              <input type="number" id="cfgCacheTtl" value="300" min="1" max="86400" />
            </div>
            <div class="field">
              <label>Hermes Home Path</label>
              <input type="text" id="cfgHermesHome" placeholder="/home/roby/.hermes" />
            </div>
            <div class="field">
              <label>Hermes API URL (Opsional)</label>
              <input type="text" id="cfgHermesApiUrl" placeholder="http://127.0.0.1:8642" />
            </div>
          </div>

          <div class="field" style="margin-top:12px;">
            <label>System Prompt Prefix (Opsional)</label>
            <input type="text" id="cfgSystemPrefix" placeholder="Instruksi tambahan opsional untuk semua percakapan dengan memori aktif..." />
          </div>

          <div id="hermesFeedback" class="status-box" style="margin-top:12px;">Belum dimuat.</div>
        </section>

        <section id="endpoints-unified" class="card">
          <h2>4. Endpoint Unified Gateway</h2>
          <table>
            <thead><tr><th>Method</th><th>Path</th><th>Keterangan</th></tr></thead>
            <tbody>
              <tr><td><span class="pill GET">GET</span></td><td><code>/</code></td><td>Info layanan, modul, engine, dan status database (Publik).</td></tr>
              <tr><td><span class="pill GET">GET</span></td><td><code>/health</code></td><td>Health check server, Antigravity, llama.cpp, Hermes, dan Neon Postgres (Publik).</td></tr>
              <tr><td><span class="pill GET">GET</span></td><td><code>/docs</code> &amp; <code>/openapi.json</code></td><td>Halaman dokumentasi interaktif dan spesifikasi OpenAPI 3.1 (Publik).</td></tr>
              <tr><td><span class="pill GET">GET</span></td><td><code>/models</code> &amp; <code>/v1/models</code></td><td>Daftar model gabungan sesuai hak akses API Key.</td></tr>
              <tr><td><span class="pill GET">GET</span></td><td><code>/api/models</code></td><td>Breakdown jumlah model per provider (Antigravity, llama.cpp, Hermes).</td></tr>
              <tr><td><span class="pill POST">POST</span></td><td><code>/api/chat</code></td><td>Chat native JSON/SSE; mendukung <code>conversation_id</code>, <code>use_hermes_memory</code>, <code>use_cache</code>.</td></tr>
              <tr><td><span class="pill POST">POST</span></td><td><code>/v1/chat/completions</code></td><td>Standar OpenAI Chat Completions (auto-routing + streaming SSE + memori opsional).</td></tr>
              <tr><td><span class="pill POST">POST</span></td><td><code>/v1/completions</code></td><td>Standar OpenAI Text Completions.</td></tr>
              <tr><td><span class="pill GET">GET</span> <span class="pill PUT">PUT</span></td><td><code>/api/config/hermes</code></td><td>Alias untuk membaca/menyimpan konfigurasi Hermes ke Neon Postgres.</td></tr>
            </tbody>
          </table>
        </section>

        <section id="endpoints-agy" class="card">
          <h2>5. Endpoint Antigravity (<code>/agy/*</code>)</h2>
          <p class="sub">Mendukung seri <code>gemini-4-hydrogen-*</code> (High/XHigh/Medium/Low), <code>gemini-3.8-flash-*</code>, <code>claude-sonnet-4-6</code>, <code>claude-opus-4-6-thinking</code>, dan <code>gpt-oss-120b-medium</code>.</p>
          <table>
            <thead><tr><th>Method</th><th>Path</th><th>Keterangan</th></tr></thead>
            <tbody>
              <tr><td><span class="pill GET">GET</span></td><td><code>/agy/models</code> &amp; <code>/agy/v1/models</code></td><td>Penemuan model live dari CLI <code>agy models</code> (<code>?fresh=true</code> untuk paksa refresh).</td></tr>
              <tr><td><span class="pill POST">POST</span></td><td><code>/agy/api/chat</code></td><td>Chat langsung Antigravity dengan dukungan <code>effort</code>, <code>conversation_id</code>, dan memori Hermes opsional.</td></tr>
              <tr><td><span class="pill POST">POST</span></td><td><code>/agy/v1/chat/completions</code></td><td>OpenAI Chat Completions khusus model cloud Antigravity.</td></tr>
            </tbody>
          </table>
        </section>

        <section id="endpoints-llama" class="card">
          <h2>6. Endpoint llama.cpp (<code>/llama/*</code>)</h2>
          <table>
            <thead><tr><th>Method</th><th>Path</th><th>Keterangan</th></tr></thead>
            <tbody>
              <tr><td><span class="pill GET">GET</span></td><td><code>/llama/status</code></td><td>Status koneksi <code>llama-server</code> dan hasil scan file <code>.gguf</code> lokal.</td></tr>
              <tr><td><span class="pill GET">GET</span></td><td><code>/llama/models</code> &amp; <code>/llama/v1/models</code></td><td>Daftar model dari llama-server + file GGUF lokal.</td></tr>
              <tr><td><span class="pill GET">GET</span></td><td><code>/llama/props</code> &amp; <code>/llama/slots</code></td><td>Diagnostik properti server dan slot aktif.</td></tr>
              <tr><td><span class="pill POST">POST</span></td><td><code>/llama/api/chat</code></td><td>Chat native ke llama.cpp + memori Hermes opsional.</td></tr>
              <tr><td><span class="pill POST">POST</span></td><td><code>/llama/v1/chat/completions</code></td><td>Direct proxy OpenAI Chat Completions (zero-buffering SSE).</td></tr>
              <tr><td><span class="pill POST">POST</span></td><td><code>/llama/v1/completions</code> &amp; <code>/llama/completion</code></td><td>Text completion OpenAI &amp; native completion llama.cpp.</td></tr>
            </tbody>
          </table>
        </section>

        <section id="endpoints-hermes" class="card">
          <h2>7. Endpoint Hermes &amp; Memori (<code>/hermes/*</code>)</h2>
          <table>
            <thead><tr><th>Method</th><th>Path</th><th>Keterangan</th></tr></thead>
            <tbody>
              <tr><td><span class="pill GET">GET</span></td><td><code>/hermes/status</code></td><td>Deteksi instalasi Hermes lokal (<code>~/.hermes</code>, binary, gateway) &amp; koneksi Neon DB.</td></tr>
              <tr><td><span class="pill GET">GET</span> <span class="pill PUT">PUT</span> <span class="pill PATCH">PATCH</span></td><td><code>/hermes/config</code></td><td>Baca dan ubah pengaturan integrasi Hermes yang tersimpan di Neon Postgres.</td></tr>
              <tr><td><span class="pill POST">POST</span></td><td><code>/hermes/config/reset</code></td><td>Kembalikan pengaturan Hermes ke nilai default lingkungan.</td></tr>
              <tr><td><span class="pill GET">GET</span> <span class="pill PUT">PUT</span></td><td><code>/hermes/memory</code></td><td>Lihat atau perbarui isi snapshot memori (<code>MEMORY.md</code> &amp; <code>USER.md</code>).</td></tr>
              <tr><td><span class="pill POST">POST</span></td><td><code>/hermes/memory/sync</code></td><td>Sinkronisasi manual memori lokal <code>~/.hermes/memories/</code> ke Neon Postgres.</td></tr>
              <tr><td><span class="pill GET">GET</span></td><td><code>/hermes/sessions</code> &amp; <code>/hermes/sessions/:id</code></td><td>Lihat daftar sesi percakapan dan riwayat pesan di Neon Postgres.</td></tr>
              <tr><td><span class="pill DELETE">DELETE</span></td><td><code>/hermes/sessions/:id</code></td><td>Hapus sesi percakapan tertentu dari database.</td></tr>
              <tr><td><span class="pill POST">POST</span></td><td><code>/hermes/cache/clear</code></td><td>Bersihkan cache respons cepat di memori server.</td></tr>
              <tr><td><span class="pill POST">POST</span></td><td><code>/hermes/api/chat</code> &amp; <code>/hermes/v1/chat/completions</code></td><td>Jalankan chat langsung lewat agen Hermes (aktif bila <code>hermes_provider_enabled=true</code>).</td></tr>
            </tbody>
          </table>
        </section>

        <section id="endpoints-router" class="card">
          <h2>8. Endpoint Free Router &amp; Auto Combo (<code>/router/*</code>)</h2>
          <p class="sub">Penemuan model gratis live dari OpenRouter (<code>:free</code> dengan dukungan tools &amp; konteks ≥64K) dan provider aktif 9Router (<code>cf</code>, <code>nvidia</code>, <code>oc</code>, <code>gemini</code>), tersinkronisasi otomatis ke combo <code>free-combo</code>.</p>
          <table>
            <thead><tr><th>Method</th><th>Path</th><th>Keterangan</th></tr></thead>
            <tbody>
              <tr><td><span class="pill GET">GET</span></td><td><code>/router/status</code></td><td>Status koneksi 9Router dan ringkasan sinkronisasi combo model gratis terakhir.</td></tr>
              <tr><td><span class="pill GET">GET</span></td><td><code>/router/models</code> &amp; <code>/router/v1/models</code></td><td>Daftar model gratis live &amp; combo (<code>?fresh=true</code> untuk sinkronisasi ulang langsung).</td></tr>
              <tr><td><span class="pill POST">POST</span></td><td><code>/router/sync</code></td><td>Memicu sinkronisasi paksa katalog OpenRouter gratis + model aktif 9Router ke combo.</td></tr>
              <tr><td><span class="pill POST">POST</span></td><td><code>/router/api/chat</code> &amp; <code>/router/v1/chat/completions</code></td><td>Chat/OpenAI proxy langsung lewat combo gratis (<code>model: "free-combo"</code>) atau model spesifik.</td></tr>
            </tbody>
          </table>
        </section>

        <section id="examples" class="card">
          <h2>9. Contoh Penggunaan &amp; Kontrol Per-Request</h2>
          <p class="sub">Gunakan header <code>X-Hermes-Memory: true|false</code> atau field body <code>use_hermes_memory</code> &amp; <code>conversation_id</code> untuk mengatur memori secara fleksibel di tiap panggilan.</p>
<pre><code># 1. Aktifkan memori Hermes &amp; simpan ke Neon Postgres
curl -X PUT http://localhost:8060/hermes/config \\
  -H "Authorization: Bearer &lt;API_KEY&gt;" \\
  -H "Content-Type: application/json" \\
  -d '{
    "enabled": true,
    "memory_enabled": true,
    "conversation_memory_enabled": true,
    "response_cache_enabled": true,
    "memory_source": "hybrid",
    "max_history_messages": 10
  }'

# 2. Chat dengan Gemini 4 Hydrogen + memori percakapan (tanpa mengulang konteks)
curl -X POST http://localhost:8060/v1/chat/completions \\
  -H "Authorization: Bearer &lt;API_KEY&gt;" \\
  -H "Content-Type: application/json" \\
  -H "X-Hermes-Session-Id: proyek-saya-01" \\
  -H "X-Hermes-Memory: true" \\
  -d '{
    "model": "gemini-4-hydrogen-high",
    "messages": [{"role": "user", "content": "Lanjutkan rencana deployment kita barusan."}]
  }'

# 3. Nonaktifkan memori khusus untuk 1 request saja
curl -X POST http://localhost:8060/api/chat \\
  -H "Authorization: Bearer &lt;API_KEY&gt;" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "gemini-4-hydrogen-medium",
    "prompt": "Pertanyaan stateless tanpa memori",
    "use_hermes_memory": false
  }'</code></pre>
        </section>
      </div>
    </div>
  </main>

  <script>
    const keyInput = document.getElementById('apiKeyInput');
    try {
      const saved = localStorage.getItem('er_ai_docs_key');
      if (saved) keyInput.value = saved;
    } catch {}

    function getAuthHeaders(withJson = false) {
      const headers = {};
      const token = keyInput.value.trim();
      if (token) headers['Authorization'] = 'Bearer ' + token;
      if (withJson) headers['Content-Type'] = 'application/json';
      return headers;
    }

    function saveApiKey() {
      try {
        localStorage.setItem('er_ai_docs_key', keyInput.value.trim());
      } catch {}
      loadLiveStatus();
    }

    async function loadLiveStatus() {
      const box = document.getElementById('liveHealthBox');
      try {
        const res = await fetch('/health');
        const data = await res.json();
        const dbOk = data?.database?.connected;
        const h = data?.providers?.hermes || {};
        box.innerHTML =
          '<strong>Status:</strong> <span class="ok">' + data.status + '</span>' +
          ' | <strong>Neon DB:</strong> <span class="' + (dbOk ? 'ok' : 'err') + '">' + (dbOk ? 'Connected' : 'Disconnected') + '</span>' +
          ' | <strong>Hermes Enabled:</strong> ' + Boolean(h.enabled) +
          ' | <strong>Memory:</strong> ' + Boolean(h.memory_enabled) +
          ' | <strong>Provider:</strong> ' + Boolean(h.provider_enabled);
      } catch (e) {
        box.innerHTML = '<span class="err">Gagal memuat /health: ' + e.message + '</span>';
      }
      if (keyInput.value.trim()) {
        loadModels(false);
        loadHermesConfig();
      }
    }

    async function loadModels(fresh) {
      const container = document.getElementById('modelsContainer');
      container.innerHTML = '<div class="status-box">Memuat daftar model...</div>';
      try {
        const res = await fetch('/api/models' + (fresh ? '?fresh=true' : ''), {
          headers: getAuthHeaders()
        });
        const data = await res.json();
        if (!res.ok) {
          container.innerHTML = '<div class="status-box err">Auth error (' + res.status + '): ' + (data?.error?.message || 'Masukkan API Key yang valid') + '</div>';
          return;
        }
        const rows = (data.models || []).map(m =>
          '<tr><td><code>' + m.id + '</code></td><td>' + m.name + '</td><td><code>' + m.provider + '</code></td><td style="color:var(--muted);">' + (m.description || '') + '</td></tr>'
        ).join('');
        container.innerHTML =
          '<div style="font-size:12px;color:var(--muted);margin-bottom:8px;">Total: <strong>' + data.total + '</strong> model (Scope: <code>' + data.auth_scope + '</code>)</div>' +
          '<table><thead><tr><th>Model ID</th><th>Nama</th><th>Provider</th><th>Deskripsi</th></tr></thead><tbody>' + rows + '</tbody></table>';
      } catch (e) {
        container.innerHTML = '<div class="status-box err">Error: ' + e.message + '</div>';
      }
    }

    async function loadHermesConfig() {
      const fb = document.getElementById('hermesFeedback');
      try {
        const res = await fetch('/hermes/config?fresh=true', { headers: getAuthHeaders() });
        const data = await res.json();
        if (!res.ok) {
          fb.innerHTML = '<span class="err">Gagal memuat config (' + res.status + '): ' + (data?.error?.message || 'Unauthorized') + '</span>';
          return;
        }
        const c = data.config;
        document.getElementById('cfgEnabled').checked = !!c.enabled;
        document.getElementById('cfgMemoryEnabled').checked = !!c.memory_enabled;
        document.getElementById('cfgConvMemory').checked = !!c.conversation_memory_enabled;
        document.getElementById('cfgCacheEnabled').checked = !!c.response_cache_enabled;
        document.getElementById('cfgProviderEnabled').checked = !!c.hermes_provider_enabled;
        document.getElementById('cfgAutoSync').checked = !!c.auto_sync_hermes_memory;
        document.getElementById('cfgMemorySource').value = c.memory_source || 'hybrid';
        document.getElementById('cfgMaxHistory').value = c.max_history_messages ?? 10;
        document.getElementById('cfgMemoryChars').value = c.memory_max_chars ?? 2200;
        document.getElementById('cfgCacheTtl').value = c.response_cache_ttl_seconds ?? 300;
        document.getElementById('cfgHermesHome').value = c.hermes_home || '';
        document.getElementById('cfgHermesApiUrl').value = c.hermes_api_url || '';
        document.getElementById('cfgSystemPrefix').value = c.system_prompt_prefix || '';
        fb.innerHTML = '<span class="ok">Config dimuat dari Neon DB.</span> Terakhir diperbarui: <code>' + c.updated_at + '</code>';
      } catch (e) {
        fb.innerHTML = '<span class="err">Error: ' + e.message + '</span>';
      }
    }

    async function saveHermesConfig() {
      const fb = document.getElementById('hermesFeedback');
      const payload = {
        enabled: document.getElementById('cfgEnabled').checked,
        memory_enabled: document.getElementById('cfgMemoryEnabled').checked,
        conversation_memory_enabled: document.getElementById('cfgConvMemory').checked,
        response_cache_enabled: document.getElementById('cfgCacheEnabled').checked,
        hermes_provider_enabled: document.getElementById('cfgProviderEnabled').checked,
        auto_sync_hermes_memory: document.getElementById('cfgAutoSync').checked,
        memory_source: document.getElementById('cfgMemorySource').value,
        max_history_messages: Number(document.getElementById('cfgMaxHistory').value),
        memory_max_chars: Number(document.getElementById('cfgMemoryChars').value),
        response_cache_ttl_seconds: Number(document.getElementById('cfgCacheTtl').value),
        hermes_home: document.getElementById('cfgHermesHome').value.trim() || undefined,
        hermes_api_url: document.getElementById('cfgHermesApiUrl').value.trim() || null,
        system_prompt_prefix: document.getElementById('cfgSystemPrefix').value.trim() || null,
      };
      try {
        const res = await fetch('/hermes/config', {
          method: 'PUT',
          headers: getAuthHeaders(true),
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok) {
          fb.innerHTML = '<span class="err">Gagal menyimpan: ' + (data?.error?.message || res.status) + '</span>';
          return;
        }
        fb.innerHTML = '<span class="ok">Berhasil disimpan!</span> persisted_to_db=<code>' + data.persisted_to_db + '</code>';
        loadLiveStatus();
      } catch (e) {
        fb.innerHTML = '<span class="err">Error: ' + e.message + '</span>';
      }
    }

    async function syncHermesMemory() {
      const fb = document.getElementById('hermesFeedback');
      try {
        const res = await fetch('/hermes/memory/sync', {
          method: 'POST',
          headers: getAuthHeaders(true),
          body: '{}',
        });
        const data = await res.json();
        if (!res.ok) {
          fb.innerHTML = '<span class="err">Gagal sync memori: ' + (data?.error?.message || res.status) + '</span>';
          return;
        }
        fb.innerHTML = '<span class="ok">Memori lokal tersinkron ke Neon DB!</span> USER.md: ' + (data.user_md?.length || 0) + ' chars, MEMORY.md: ' + (data.memory_md?.length || 0) + ' chars.';
      } catch (e) {
        fb.innerHTML = '<span class="err">Error: ' + e.message + '</span>';
      }
    }

    loadLiveStatus();
  </script>
</body>
</html>`;

docsRouter.get('/docs', (c) => {
  return c.html(docsHtml);
});

docsRouter.get('/openapi.json', (c) => {
  return c.json(openApiSpec);
});
