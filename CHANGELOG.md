# 📝 Catatan Perubahan (Changelog) — `er-ai-rest`

Semua perubahan penting pada proyek **`er-ai-rest`** didokumentasikan dalam berkas ini. Format mengacu pada [Keep a Changelog](https://keepachangelog.com/id/1.0.0/) dan mematuhi [Semantic Versioning](https://semver.org/lang/id/).

---

## [1.7.0] — 2026-12-12

### 🚀 Ditambahkan (Added)
- **Modul Free Router & Auto-Sync Combo (`/router/*`)**:
  - Penemuan model gratis secara live dari OpenRouter (`https://openrouter.ai/api/v1/models`, filter `:free` / `openrouter/free` dengan `supported_parameters` mengandung `tools` dan `context_length >= 64000`) serta dari 9Router aktif (`openrouter`, `cf`, `nvidia`, `oc`, `gemini`).
  - Rute baru `GET /router/status`, `GET /router/models`, `GET /router/v1/models`, `POST /router/sync`, `POST /router/api/chat`, dan `POST /router/v1/chat/completions`.
  - Penambahan `free-combo` dan model router ke endpoint terpadu (`/models`, `/v1/models`, `/api/models`, `/api/chat`, `/v1/chat/completions`).
  - Sinkronisasi berkala otomatis setiap 6 jam (serta opsional sinkronisasi langsung ke database SQLite 9Router saat `NINE_ROUTER_DB_PATH` diatur).
  - Pembaruan dokumentasi `/docs`, `/openapi.json`, dan skenario uji otomatis `labs/test-runner.ts`.

---

## [1.5.0] — 2026-11-02

### 🚀 Ditambahkan (Added)
- **Endpoint Completions OpenAI (`/v1/completions` & `/llama/v1/completions`)**:
  - Penambahan rute pelengkap teks standar OpenAI untuk mendukung aplikasi coding, pelengkapan baris kode, dan prompt completion tanpa dependensi chat format.
  - Penambahan rute native llama.cpp (`/llama/completion`, `/llama/props`, `/llama/slots`) untuk monitoring status server dan penggunaan langsung.
- **Unit Systemd Resmi `er-ai-rest.service`**:
  - Berkas unit systemd terstandarisasi untuk menggantikan unit `agy-rest.service`.

### ⚡ Optimalisasi Performa & Perbaikan Bug (Performance & Fixes)
- **Direct Native Proxying Llama.cpp**:
  - Respons sub-detik (~300ms) melalui transmisi langsung (*direct stream pipeline*) tanpa overhead de-serialisasi JSON per chunk.
  - Resolusi model instan dari memori (*in-memory alias resolver*) tanpa panggilan HTTP preflight ganda yang sebelumnya menambah jeda 1-3 detik per request.
  - Eliminasi fallback CLI otomatis yang sebelumnya menyebabkan pemuatan ulang file bobot model 800MB ke memori dan membebani 100% inti CPU.
  - Preservasi format percakapan utuh (`messages`, `roles`, instruksi sistem) dan mode penalaran (`reasoning_content`), sehingga kualitas respons model tetap cerdas dan presisi.

### 🔄 Diubah & Ditingkatkan (Changed)
- **Migrasi Layanan `finis.sh`**:
  - Skrip deployment `finis.sh` kini secara default mengelola service unit `er-ai-rest` dengan mekanisme auto-migrasi dan penonaktifan unit lama `agy-rest`.
  - Pembaruan pengujian otomatis di `labs/test-runner.ts` mencakup pengujian endpoint completions lokal dan produksi (19/19 skenario PASS).

---

## [1.4.0] — 2026-11-02

### 🚀 Ditambahkan (Added)
- **Pencarian Model Dinamis Waktu-Nyata (`Dynamic Model Discovery`)**:
  - `GET /api/models`: Rekapitulasi status seluruh model aktif, sumber deteksi, dan pengelompokan per engine.
  - Deteksi model live Antigravity langsung dari perintah CLI `agy models`.
  - Pemindaian berkas model lokal `.gguf` secara otomatis pada disk komputer (`~/.cache/huggingface/hub/`, `~/models`, `~/.llama-app/models`).
- **Skrip Otomatisasi Deploy VPS & Pembersihan Cache (`finis.sh`)**:
  - Menghapus folder `dist/` lama, cache kompilasi TypeScript (`tsconfig.tsbuildinfo`), dan `node_modules/.cache`.
  - Menginstal dependensi terverifikasi via `pnpm install --frozen-lockfile`.
  - Kompilasi TypeScript ke JavaScript siap produksi.
  - Otomatis me-restart systemd service `agy-rest` di lingkungan VPS Linux.
  - Menjalankan uji kesehatan mandiri (`curl /health`).
- **Laboratorium Pengujian Terpadu (`labs/`)**:
  - `labs/index.html`: Web GUI Testing Laboratory interaktif dengan monitor live ping, pemilih endpoint preset, editor request JSON, real-time SSE stream reader, dan visualisasi security matrix.
  - `labs/test-runner.ts`: Skrip pengujian otomatis terminal (`pnpm run test:endpoints`) mencakup 16 skenario uji dengan laporan status berwarna dan penghitung latensi.
  - `labs/serve.ts`: Server pengujian lokal berbasis Hono di port 8061 (`pnpm run test:lab`).
- **Dokumentasi Terpisah per Modul**:
  - `docs/agy/README.md`: Panduan khusus integrasi dan pemakaian model Antigravity.
  - `docs/llama/README.md`: Panduan khusus integrasi dan pemakaian model lokal llama.cpp.
  - `docs/README.md`: Indeks master navigasi dokumentasi.

### 🔄 Diubah & Ditingkatkan (Changed)
- **Refactoring Arsitektur Rute Modular (`src/routes/`)**:
  - Seluruh logika rute dipindahkan ke dalam folder `src/routes/` (`agy.ts`, `llamacpp.ts`, `gateway.ts`, `index.ts`).
  - Berkas `src/index.ts` dirampingkan murni sebagai inisialisasi server, middleware CORS, dan pemasangan router.

---

## [1.3.0] — 2026-11-02

### 🚀 Ditambahkan (Added)
- **Prefiks Rute Modular Mandiri**:
  - Prefiks `/agy/*` untuk akses khusus Antigravity (`/agy/v1/chat/completions`, `/agy/v1/models`, `/agy/api/chat`).
  - Prefiks `/llama/*` untuk akses khusus llama.cpp (`/llama/v1/chat/completions`, `/llama/v1/models`, `/llama/status`).
  - Rute gerbang cerdas terpadu di `/v1/*` tetap dipertahankan untuk kompatibilitas klien OpenAI.

---

## [1.2.0] — 2026-11-02

### 🛡️ Keamanan (Security)
- **Pemisahan Kunci API & Hak Akses (Role Separation)**:
  - `API_KEY` (Master Key): Akses penuh ke semua engine dan model.
  - `AGY_API_KEY`: Dibatasi secara ketat hanya untuk model cloud Antigravity.
  - `LLAMA_API_KEY`: Dibatasi secara ketat hanya untuk model lokal offline llama.cpp.
  - Perlindungan otomatis dengan status `403 Forbidden` jika kunci lokal mencoba mengakses kuota model cloud (atau sebaliknya).
  - Penyaringan daftar model dinamis sesuai hak akses token klien.

---

## [1.1.0] — 2026-11-02

### 🚀 Ditambahkan (Added)
- **Dukungan Engine llama.cpp (Model Lokal GGUF)**:
  - Integrasi model lokal mandiri tanpa ketergantungan internet.
  - Dual-mode otomatis: mendeteksi server HTTP `llama serve` atau menjalankan biner CLI `llama completion` secara mandiri.
  - Streaming respons real-time (SSE) untuk model lokal.
  - Kompatibel dengan model Qwen 3.5, Llama 3.2, Mistral, dan DeepSeek R1 GGUF.

---

## [1.0.0] — 2026-11-02

### 🚀 Rilis Perdana (Initial Release)
- Gerbang REST API dan OpenAI-compatible untuk **Google Antigravity CLI (`agy`)**.
- Endpoint kompatibel `/v1/chat/completions` dan `/v1/models`.
- Streaming teks waktu-nyata berbasis Server-Sent Events (SSE).
- Dukungan model penalaran Gemini 3.8 Flash, Claude Sonnet 4.6, dan GPT-OSS 120B.
- Pelanjutan riwayat sesi percakapan berkelanjutan via `conversation_id`.
- Autentikasi token akses mandiri via Bearer Header.
