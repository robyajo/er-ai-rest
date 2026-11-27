# 🧠 Panduan Integrasi Hermes, Memori Percakapan & Neon Postgres

Modul **Hermes (`hermes`)** pada `er-ai-rest` memungkinkan Anda menghubungkan gateway AI dengan memori Hermes di sistem lokal (`~/.hermes/memories/`) serta menyimpan pengaturan dan riwayat percakapan secara persisten di **Neon Postgres** menggunakan **Drizzle ORM**.

Fitur ini **bersifat opsional** dan dapat diatur secara global melalui database atau per-permintaan lewat payload/header.

---

## 🎯 Manfaat Utama

1. **Mengingat Konteks Pengguna & Lingkungan (`MEMORY.md` & `USER.md`):** AI langsung memahami preferensi dan profil Anda tanpa perlu mengulang penjelasan yang sama di awal chat.
2. **Memori Percakapan Persisten (`conversation_id`):** Cukup kirim `conversation_id` atau header `X-Hermes-Session-Id` — server mengingat riwayat chat di Neon Postgres dan otomatis meringkas giliran lama agar prompt tetap ringkas dan cepat.
3. **Cache Respons Cepat Opsional (`response_cache_enabled`):** Permintaan berulang yang identik dapat dibalas langsung dari cache dalam hitungan milidetik.
4. **Mode Provider Hermes Langsung (Opsional):** Jika `hermes_provider_enabled` diaktifkan, Anda dapat memanggil agen Hermes secara langsung via `/hermes/v1/chat/completions` atau `model: "hermes-agent"`.

---

## 🌐 Endpoint Manajemen Hermes & Memori

| Method | Endpoint | Deskripsi |
| :--- | :--- | :--- |
| `GET` | `/hermes/status` | Cek status instalasi Hermes lokal (`~/.hermes`, binary, gateway) & koneksi Neon Postgres |
| `GET` | `/hermes/config` | Baca pengaturan Hermes yang tersimpan di Neon Postgres (alias: `GET /api/config/hermes`) |
| `PUT` / `PATCH` | `/hermes/config` | Ubah dan simpan pengaturan ke Neon Postgres (alias: `PUT /api/config/hermes`) |
| `POST` | `/hermes/config/reset` | Kembalikan pengaturan ke default `.env` |
| `GET` | `/hermes/memory` | Lihat isi memori aktif (`USER.md` & `MEMORY.md` atau snapshot Neon DB) |
| `POST` | `/hermes/memory/sync` | Sinkronisasi manual `~/.hermes/memories/*` ke tabel `hermes_memory_snapshots` |
| `PUT` | `/hermes/memory` | Perbarui snapshot memori di Neon Postgres (dan opsional ke file lokal) |
| `GET` | `/hermes/sessions` | Daftar sesi percakapan yang tersimpan di Neon Postgres |
| `GET` | `/hermes/sessions/:id` | Detail sesi & daftar pesan |
| `DELETE` | `/hermes/sessions/:id` | Hapus sesi percakapan |
| `POST` | `/hermes/cache/clear` | Kosongkan cache respons cepat |
| `POST` | `/hermes/api/chat` | Chat langsung dengan agen Hermes (jika `hermes_provider_enabled: true`) |
| `POST` | `/hermes/v1/chat/completions` | Chat OpenAI-compatible dengan agen Hermes |

---

## ⚙️ Pengaturan yang Tersimpan di Database

| Field | Tipe | Default | Fungsi |
| :--- | :--- | :--- | :--- |
| `enabled` | `boolean` | `false` (env) | Master toggle integrasi Hermes |
| `memory_enabled` | `boolean` | `true` | Suntikkan memori `USER.md` & `MEMORY.md` ke prompt |
| `conversation_memory_enabled` | `boolean` | `true` | Simpan & ingat riwayat percakapan per `conversation_id` |
| `hermes_provider_enabled` | `boolean` | `false` | Izinkan routing langsung ke agen Hermes (`hermes-agent`) |
| `memory_source` | `string` | `"hybrid"` | Sumber memori: `"hybrid"`, `"hermes_files"`, atau `"neon_db"` |
| `auto_sync_hermes_memory` | `boolean` | `true` | Otomatis sinkronkan memori lokal ke Neon Postgres |
| `sync_write_to_hermes` | `boolean` | `false` | Izinkan penulisan balik ke file `~/.hermes/memories/` |
| `response_cache_enabled` | `boolean` | `false` | Aktifkan cache respons cepat untuk prompt identik |
| `response_cache_ttl_seconds` | `number` | `300` | Lama penyimpanan cache (1–86400 detik) |
| `max_history_messages` | `number` | `10` | Jumlah pesan terbaru yang dikirim ke konteks AI |
| `memory_max_chars` | `number` | `2200` | Batas karakter memori Hermes agar prompt tetap cepat |
| `system_prompt_prefix` | `string \| null` | `null` | Instruksi tambahan opsional |

---

## 💻 Contoh Penggunaan

### 1. Mengaktifkan Memori Hermes & Menyimpan ke Neon Postgres

```bash
curl -X PUT http://localhost:8060/hermes/config \
  -H "Authorization: Bearer sk-agy-roby-master-key-8060" \
  -H "Content-Type: application/json" \
  -d '{
    "enabled": true,
    "memory_enabled": true,
    "conversation_memory_enabled": true,
    "response_cache_enabled": true,
    "memory_source": "hybrid"
  }'
```

### 2. Percakapan Berkelanjutan Tanpa Mengulang Konteks

```bash
# Pesan pertama
curl -X POST http://localhost:8060/api/chat \
  -H "Authorization: Bearer sk-agy-roby-master-key-8060" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "gemini-4-hydrogen-high",
    "conversation_id": "sesi-project-a",
    "prompt": "Target rilis kita minggu depan hari Jumat."
  }'

# Pesan kedua (cukup kirim conversation_id yang sama)
curl -X POST http://localhost:8060/api/chat \
  -H "Authorization: Bearer sk-agy-roby-master-key-8060" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "gemini-4-hydrogen-high",
    "conversation_id": "sesi-project-a",
    "prompt": "Kapan target rilis kita tadi?"
  }'
```

### 3. Override Per-Request (Opsional)

Anda dapat memaksa menyalakan atau mematikan memori hanya untuk 1 request menggunakan header atau body:
- Header: `X-Hermes-Memory: false` (matikan memori) atau `X-Hermes-Memory: true` (nyalakan memori)
- Header sesi: `X-Hermes-Session-Id: <id>` atau `X-Conversation-Id: <id>`
- Body JSON: `"use_hermes_memory": false`, `"use_cache": false`
