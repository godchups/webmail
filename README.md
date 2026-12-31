# Webmail — Inbox Multi-User Self-Hosted

Aplikasi webmail multi-user siap produksi: **Next.js 16** (App Router, TypeScript strict), **PostgreSQL + Drizzle ORM**, **Better Auth**, **Tailwind CSS v4 + shadcn/ui**, dan **worker** terpisah untuk memproses email.

Email masuk dari **Cloudflare Email Worker** dikirim sebagai JSON (email mentah base64) ke `POST /api/webhooks/email`. Aplikasi menyimpan email mentah ke storage (filesystem atau S3/R2), menaruh job di antrean PostgreSQL, lalu langsung membalas `200`. Worker mengambil job, mem-parse MIME dengan `postal-mime`, menyimpan metadata/badan email ke PostgreSQL, lampiran ke storage, dan memberi tahu UI lewat SSE.

---

## Daftar isi

- [Fitur](#fitur)
- [Arsitektur](#arsitektur)
- [Struktur folder](#struktur-folder)
- [Menjalankan secara lokal (development)](#menjalankan-secara-lokal-development)
- [Menjalankan dengan Docker Compose](#menjalankan-dengan-docker-compose)
- [Environment变量](#environment-variabel)
- [Seed admin pertama](#seed-admin-pertama)
- [Migrasi database](#migrasi-database)
- [Webhook email](#webhook-email)
- [Contoh Cloudflare Email Worker](#contoh-cloudflare-email-worker)
- [Storage: lokal & S3/R2](#storage-lokal--s3r2)
- [Akun, undangan, dan peran](#akun-undangan-dan-peran)
- [Alamat email & plus addressing](#alamat-email--plus-addressing)
- [Pencarian, aturan, label](#pencarian-aturan-label)
- [Retensi, kuota, dan worker](#retensi-kuota-dan-worker)
- [Keamanan](#keamanan)
- [Pengujian](#pengujian)
- [Deploy produksi](#deploy-produksi)
- [Batasan & catatan](#batasan--catatan)

---

## Fitur

### Kotak masuk
- Daftar email dengan **cursor paging** (keyset, stabil saat ada email baru), filter folder: Inbox, Berbintang, Arsip, Sampah, Semua.
- Aksi baca/belum dibaca, bintang, arsip, pindah ke sampah, pulihkan, hapus permanen dari sampah, tambah/hapus label — satu per email maupun **bulk** (pilih beberapa / pilih semua yang termuat).
- **Pencarian full-text bahasa Indonesia** (prefix matching dan stemming ringan) dengan fallback `ILIKE`; filter pengirim, tanggal, lampiran, belum dibaca, alamat tujuan, label.
- **Thread** percakapan berdasarkan `In-Reply-To`/`Message-ID`/subjek yang dinormalisasi.
- Detail email:
  - **HTML aman** dirender di `iframe sandbox=""` (tanpa script, form, same-origin) memakai `srcdoc`; gambar remote diblokir sampai pengguna menekan "Tampilkan gambar"; gambar inline `cid:` dipetakan ke data URL setelah verifikasi magic bytes.
  - Tab **Teks** (plain text), **Header**, **.eml** mentah.
  - Badge **SPF / DKIM / DMARC** — hanya `Authentication-Results` pertama dari `mx.cloudflare.net` yang dipercaya (bukan dari pengirim).
  - Lampiran selalu diunduh (`Content-Disposition: attachment`, `application/octet-stream`, `nosniff`).
- **SSE** (`/api/emails/events`) untuk notifikasi email baru + **notifikasi browser** (Web Notifications) dan toast.
- Tema terang/gelap, UI bahasa Indonesia, responsif (sidebar → sheet di mobile).
- Shortcut keyboard: `j`/`k` navigasi, `s` bintang, `u` belum dibaca, `e` arsip, `#` sampah, `/` fokus pencarian, `g` lalu `i` inbox.

### Pengaturan pengguna
- **Alamat & klaim**: lihat alamat yang dimiliki, ajukan klaim alamat yang tersedia (menunggu persetujuan admin).
- **Aturan otomatis**: aturan berbasis pengirim/subjek/ada-lampiran → label, bintang, arsip, atau sampah.
- **Label**: buat, ubah warna, hapus.
- **Akun**: ubah nama, ubah kata sandi, lihat pemakaian penyimpanan.

### Panel admin (`/admin`)
- **Ringkasan**: total email, tidak terklaim, pengguna, pemakaian storage, grafik email 14 hari, pengguna dengan storage terbesar, status antrean job.
- **Pengguna**: buat undangan (peran `user`/`admin`, tautan berlaku 7 hari, tampil sekali), ubah peran, atur kuota penyimpanan, hapus pengguna.
- **Domain**: tambah, aktif/nonaktif, hapus.
- **Alamat**: tambah alamat (dengan/ tanpa pemilik), pindahkan kepemilikan, hapus.
- **Klaim**: setujui/tolak pengajuan klaim alamat.
- **Antrean**: lihat jumlah job per status, daftar job gagal beserta error, proses ulang per job atau semua.
- **Email tidak terklaim**: email ke alamat tanpa pemilik — hanya terlihat admin, bisa dihapus permanen (dan berpindah ke pengguna saat klaim disetujui).
- **Retensi & kuota**: retensi Sampah, retensi Inbox, kuota bawaan pengguna, interval worker retensi.
- **Audit log**: catatan tindakan administratif/keamanan tanpa isi email atau rahasia.

---

## Arsitektur

```
Cloudflare Email Worker
        │  POST /api/webhooks/email  (Authorization: Bearer WEBHOOK_SECRET)
        ▼
┌──────────────────────┐          ┌───────────────────────────┐
│  Next.js app         │─────────▶│  PostgreSQL               │
│  route handlers + UI │          │  metadata, antrean job,   │
│  SSE                 │          │  tsvector pencarian       │
└──────────┬───────────┘          └─────────────┬─────────────┘
           │ pg_notify + polling SSE             │ FOR UPDATE SKIP LOCKED
           │                                     │
           │                          ┌──────────▼──────────┐
           │                          │  Worker (Node/tsx)  │
           │                          │  postal-mime, aturan│
           │                          │  retensi            │
           │                          └──────────┬──────────┘
           │                                     │
           │                          ┌──────────▼──────────┐
           └─────────────────────────▶│  Storage (FS / S3)  │
                                      └─────────────────────┘
```

Alur webhook:
1. Verifikasi `Authorization: Bearer <WEBHOOK_SECRET>` (timing-safe), `Content-Type: application/json`, rate limit 120/menit per IP, dan batas body `WEBHOOK_MAX_BYTES` (default 40 MB).
2. Validasi payload Zod: `envelope.from`, `envelope.to`, `rawBase64`, `receivedAt`, opsional `rawSize` & `headers`.
3. Deduplikasi idempoten dengan `sha256(raw + "\n" + envelope.to)` — duplikat mengembalikan `200 { ok: true, duplicate: true, id }`.
4. Simpan email mentah ke `raw/<hash>.eml`, buat baris `emails` (penerima ditentukan dari `envelope.to`, **bukan** header `To`), enqueue job `ingest`, balas `200` + `pg_notify`.
5. Worker mem-parse MIME, menyimpan badan teks/HTML tersanitasi, lampiran, header, hasil autentikasi, thread, `tsvector`, menerapkan aturan otomatis, dan mengirim notifikasi SSE ke pemilik email (bila alamat terklaim).
6. Job gagal di-retry dengan backoff eksponensial (5 detik → maks 15 menit); setelah `max_attempts` berstatus `failed` dan bisa diproses ulang dari panel admin. Job `processing` yang macet dipulihkan otomatis.

---

## Struktur folder

```
src/
  app/
    (auth)/login, register          # halaman auth
    (app)/inbox, settings, admin    # halaman aplikasi (guard sesi)
    api/
      webhooks/email/               # webhook Cloudflare
      emails/                       # list, detail, actions, delete, eml, html, events (SSE)
      attachments/[id]/             # unduhan lampiran
      labels/, rules/, addresses/mine, me, invitations/[token]
      admin/                        # stats, users, domains, addresses, claims, jobs, audit, unclaimed, settings
      auth/[...all]/                # handler Better Auth
  components/
    admin/, auth/, mail/, settings/, app-shell.tsx, ui/ (shadcn)
  db/                               # schema Drizzle + koneksi lazy
  lib/                              # auth, storage, parsing, sanitasi, job, retensi, pencarian, dll.
  worker/                           # loop worker + entry point
drizzle/                            # migrasi SQL (drizzle-kit)
scripts/                            # migrate, seed, send-test-webhook
tests/                              # vitest: webhook, parser, sanitasi, isolasi, admin, lib
```

---

## Menjalankan secara lokal (development)

Prasyarat: Node.js 22+, PostgreSQL 15+ (disarankan 17), npm.

```bash
npm install
cp .env.example .env
# sesuaikan DATABASE_URL, BETTER_AUTH_SECRET, WEBHOOK_SECRET, SEED_ADMIN_*
npm run db:migrate
npm run seed
```

Jalankan tiga proses di terminal terpisah:

```bash
npm run dev        # aplikasi di http://localhost:3000
npm run worker     # worker parsing email
```

Login di `http://localhost:3000/login` dengan `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`.

Mengirim email uji:

```bash
npm run send-test-webhook -- --to=admin@contoh.id
# opsi: --from= --subject= --text= --url= --secret=
```

> Untuk menguji tampilan penuh, buat domain + alamat untuk admin di `/admin` (menu **Domain** → **Alamat**) atau isi `SEED_DOMAIN`/`SEED_ADDRESS` sebelum `npm run seed`. Tanpa alamat terdaftar, email masuk dianggap **tidak terklaim** dan hanya terlihat di panel admin.

### Database development cepat via Docker

```bash
docker run -d --name webmail-pg -e POSTGRES_USER=webmail -e POSTGRES_PASSWORD=postgres \
  -e POSTGRES_DB=webmail -p 5432:5432 postgres:17-alpine
# DATABASE_URL=postgres://webmail:postgres@localhost:5432/webmail
```

---

## Menjalankan dengan Docker Compose

`docker-compose.yml` menyediakan layanan `db` (PostgreSQL 17), `migrate` (job sekali jalan), `app` (Next.js standalone), dan `worker`.

```bash
cp .env.example .env
# WAJIB ganti BETTER_AUTH_SECRET, WEBHOOK_SECRET, SEED_ADMIN_PASSWORD, dan POSTGRES_PASSWORD
docker compose up -d --build
# tunggu migrasi selesai, lalu seed admin sekali:
docker compose run --rm app npm run seed
```

Aplikasi tersedia di `http://localhost:3000`. Volume `pgdata` menyimpan database dan `storage_data` menyimpan email mentah + lampiran (keduanya harus persisten).

Catatan:
- `docker-compose.yml` meng-override `DATABASE_URL` ke host `db`.
- Untuk produksi, letakkan reverse proxy TLS (Caddy/Nginx/Cloudflare Tunnel) di depan port `3000`, dan set `BETTER_AUTH_URL` ke URL publik HTTPS.
- `POSTGRES_PASSWORD` di `.env` dipakai sebagai password database pada compose (default `webmail` — **ganti**).
- Image yang sama dipakai untuk app, migrate, worker, dan seed. Build image hanya sekali: `docker compose build`.

---

## Variabel environment

Lihat `.env.example`. Ringkasan:

| Variabel | Wajib | Default | Keterangan |
|---|---|---|---|
| `DATABASE_URL` | ya | — | URL PostgreSQL, mis. `postgres://webmail:pass@host:5432/webmail` |
| `DATABASE_URL_TEST` | tidak | — | Jika diisi, test memakai database ini (mis. `webmail_test`) |
| `BETTER_AUTH_SECRET` | ya | — | Secret Better Auth, minimal 32 karakter (`openssl rand -hex 32`) |
| `BETTER_AUTH_URL` | ya | `http://localhost:3000` | URL publik aplikasi; dipakai untuk cookie & tautan undangan |
| `TRUSTED_ORIGIN` | tidak | — | Satu origin tambahan yang dipercaya Better Auth (mis. URL preview); `BETTER_AUTH_URL` sudah otomatis dipercaya |
| `WEBHOOK_SECRET` | ya | — | Secret webhook, minimal 16 karakter (`openssl rand -hex 24`) |
| `STORAGE_DRIVER` | tidak | `local` | `local` atau `s3` |
| `STORAGE_LOCAL_ROOT` | tidak | `./data/storage` | Direktori storage lokal (relatif terhadap cwd proses) |
| `S3_ENDPOINT` | jika s3 | — | Endpoint S3/R2/MinIO |
| `S3_REGION` | tidak | `auto` | Region S3 (R2: `auto`) |
| `S3_BUCKET` | jika s3 | — | Nama bucket |
| `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | jika s3 | — | Kredensial S3 |
| `S3_FORCE_PATH_STYLE` | tidak | `false` | `true` untuk MinIO/path-style |
| `WEBHOOK_MAX_BYTES` | tidak | `41943040` (40 MB) | Batas ukuran body webhook (byte) |
| `DATABASE_POOL_SIZE` | tidak | `10` | Koneksi maksimum pool per proses |
| `WORKER_POLL_MS` | tidak | `2000` | Interval polling worker saat antrean kosong |
| `LOG_LEVEL` | tidak | `info` | `debug` / `info` / `warn` / `error` |
| `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` | seed | — | Akun admin pertama (password minimal 10 karakter) |
| `SEED_ADMIN_NAME` | tidak | `Administrator` | Nama admin |
| `SEED_DOMAIN` / `SEED_ADDRESS` | tidak | — | Domain + local-part alamat admin yang dibuat saat seed |
| `TEST_EMAIL_TO` | tidak | `SEED_ADMIN_EMAIL` | Tujuan default skrip `send-test-webhook` |

`POSTGRES_PASSWORD` dan `POSTGRES_PORT` (port host untuk PostgreSQL, default `5432`) hanya dipakai `docker-compose.yml`.

---

## Seed admin pertama

```bash
npm run seed
# atau di Docker:
docker compose run --rm app npm run seed
```

- Idempoten: jika email admin sudah ada, seed dilewati.
- Hash kata sandi memakai `hashPassword` dari `better-auth/crypto`; akun credential disimpan sesuai skema Better Auth.
- Tidak ada pendaftaran publik: pengguna baru hanya bisa dibuat lewat **undangan admin** di `/admin` → **Pengguna** → **Buat undangan**. Tautan undangan (`/register?token=...`) berlaku 7 hari, sekali pakai, dan token hanya disimpan dalam bentuk hash SHA-256.
- Bila `SEED_DOMAIN` diisi, domain dibuat; bila `SEED_ADDRESS` juga diisi, alamat `<SEED_ADDRESS>@<SEED_DOMAIN>` langsung dimiliki admin.

---

## Migrasi database

Skema ada di `src/db/schema.ts`, migrasi SQL di `drizzle/`.

```bash
npm run db:generate   # buat migrasi baru setelah mengubah schema.ts (drizzle-kit)
npm run db:migrate    # jalankan migrasi (idempoten, tercatat di __drizzle_migrations)
```

Pada Docker Compose, migrasi berjalan otomatis lewat service `migrate` sebelum `app` dan `worker` start.

---

## Webhook email

**Kontrak tetap** — jangan diubah tanpa memperbarui Cloudflare Worker:

```http
POST /api/webhooks/email
Authorization: Bearer <WEBHOOK_SECRET>
Content-Type: application/json
```

```json
{
  "envelope": { "from": "pengirim@luar.id", "to": "nama@domain.id" },
  "rawSize": 12345,
  "receivedAt": "2026-01-01T00:00:00.000Z",
  "headers": [["from", "..."], ["subject", "..."]],
  "rawBase64": "<email RFC 5322 mentah, base64>"
}
```

Respons:
- `200 {"ok":true,"duplicate":false,"id":"<uuid>"}` — diterima, job diantrekan.
- `200 {"ok":true,"duplicate":true,"id":"<uuid>"}` — duplikat (hash sama), tidak membuat job baru.
- `400` payload/base64 tidak valid · `401` secret salah · `413` body terlalu besar · `415` bukan JSON · `429` rate limit · `500` error internal.

Catatan:
- `envelope.to` menentukan penerima (bukan header `To`). Alamat dinormalisasi lowercase.
- `rawSize` tidak dipakai untuk validasi ukuran; ukuran sebenarnya dihitung dari hasil decode `rawBase64`.
- `receivedAt` harus ISO-8601 dengan offset/zona waktu (`Z` atau `+07:00`).
- Rate limit 120 request/menit per IP.
- Isi email dan secret **tidak pernah** ditulis ke log; log hanya metadata/ringkasan error.

---

## Contoh Cloudflare Email Worker

Deploy sebagai Email Worker dan arahkan route domain (Email Routing → Email Workers → Send to a Worker) ke Worker ini. Ganti `WEBHOOK_URL` dan set secret `WEBHOOK_SECRET` lewat `wrangler secret put WEBHOOK_SECRET`.

```js
// wrangler.toml
// name = "webmail-ingest"
// main = "src/index.js"
// compatibility_date = "2025-01-01"

function toBase64(bytes) {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export default {
  async email(message, env, ctx) {
    // Batasi agar tidak melebihi WEBHOOK_MAX_BYTES (default 40 MB);
    // Cloudflare sendiri membatasi ukuran email yang bisa diproses.
    const rawBuf = await new Response(message.raw).arrayBuffer();
    const raw = new Uint8Array(rawBuf);

    const payload = {
      envelope: { from: message.from, to: message.to },
      rawSize: raw.byteLength,
      receivedAt: new Date().toISOString(),
      headers: [...message.headers.entries()],
      rawBase64: toBase64(raw),
    };

    // Retry singkat; webhook aplikasi idempoten sehingga aman dikirim ulang.
    let lastError = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetch(env.WEBHOOK_URL, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${env.WEBHOOK_SECRET}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(payload),
        });
        if (res.ok) return;
        lastError = new Error(`webhook status ${res.status}`);
        if (res.status >= 400 && res.status < 500 && res.status !== 429) break;
      } catch (err) {
        lastError = err;
      }
      await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
    }
    // Bila gagal total, tolak agar pengirim tahu email tidak diterima.
    message.setReject("Webmail sementara tidak dapat menerima email");
    console.error("webhook gagal", lastError?.message ?? "unknown");
  },
};
```

> `env.WEBHOOK_URL` dan `env.WEBHOOK_SECRET` diatur sebagai secrets/variables Worker (mis. `wrangler secret put WEBHOOK_SECRET`), bukan di source code. Pastikan domain tujuan email sudah terdaftar di panel admin (**Domain** + **Alamat**); jika belum, email tetap disimpan sebagai **tidak terklaim** dan hanya terlihat admin.

---

## Storage: lokal & S3/R2

Interface `Storage` (`src/lib/storage/index.ts`) mendukung `local` (filesystem) dan `s3` (AWS SDK S3, kompatibel R2/MinIO).

- **Lokal** (`STORAGE_DRIVER=local`): file disimpan di `STORAGE_LOCAL_ROOT`; kunci `raw/<hash>.eml` dan `attachments/<emailId>/<part>-<uuid>`. Pastikan direktori ini persisten dan bisa ditulis proses app + worker.
- **S3/R2** (`STORAGE_DRIVER=s3`): set `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` (dan `S3_FORCE_PATH_STYLE=true` untuk MinIO). Contoh R2: endpoint `https://<account-id>.r2.cloudflarestorage.com`, region `auto`.

App dan worker **wajib memakai storage dan database yang sama**. Saat pindah storage, data lama tidak otomatis tersalin.

---

## Akun, undangan, dan peran

- Peran: `admin` dan `user`. Route `/admin` dan seluruh `/api/admin/*` dibatasi untuk admin di server.
- Sign-up publik dinonaktifkan (`emailAndPassword.disableSignUp: true`). Registrasi hanya lewat `POST /api/invitations/[token]` yang memvalidasi token undangan, email undangan, dan rate limit.
- Login dibatasi: 10 percobaan/menit per IP dan 5/menit per email (juga ada rate limit global route auth). Kata sandi minimal 10 karakter.
- Semua query email di server dibatasi kepemilikan (`ownerUserId = user.id`); akses ke email pengguna lain mengembalikan `404`. Email tidak terklaim (`ownerUserId = NULL`) tidak pernah muncul di API pengguna.

---

## Alamat email & plus addressing

- Setiap alamat (`local_part@domain`) dimiliki satu pengguna atau `NULL` (tidak terklaim).
- Plus addressing: email ke `nama+tag@domain` masuk ke alamat `nama@domain` (base) bila base terdaftar; jika tidak, dicoba alamat persis `nama+tag@domain`; jika tidak ada juga, jadi email tidak terklaim.
- Pengguna dapat mengklaim alamat yang belum dimiliki lewat Pengaturan; admin menyetujui/menolak. Menyetujui klaim memindahkan email tidak terklaim di alamat tersebut ke pengguna.

---

## Pencarian, aturan, label

- Pencarian memakai `tsvector` (konfigurasi `simple`) yang dihitung saat ingest dengan normalisasi + stemming ringan bahasa Indonesia (me-/peng- → k, meny-/peny- → s, mem-/pem- → p, men-/pen- → t) dan query prefix. Bila belum terindeks, query fallback ke `ILIKE`.
- Aturan otomatis per pengguna: cocokkan pengirim (mengandung), subjek (mengandung), ada lampiran, atau kombinasi; aksi: tambah label, bintang, arsip, atau sampah. Aturan dijalankan worker saat ingest.
- Label dibuat di Pengaturan; bisa juga ditambah lewat aksi massal di inbox.

---

## Retensi, kuota, dan worker

Worker (`src/worker/main.ts`) melakukan:
1. Mengambil job `ingest`/`retention` dengan `FOR UPDATE SKIP LOCKED`.
2. Memulihkan job `processing` yang macet (>5 menit) setiap 60 detik.
3. Menjalankan retensi sesuai `retentionIntervalMinutes` (default 60 menit):
   - email di Sampah lebih lama dari `trashRetentionDays` dihapus permanen (termasuk file storage),
   - bila `inboxRetentionDays > 0`, email non-arsip di Inbox yang lebih lama dihapus,
   - email yang melebihi kuota penyimpanan pengguna (yang sudah dibaca) dibersihkan untuk mengembalikan kuota.
4. Membersihkan record rate limit lama.

Kuota default pengguna baru = `defaultQuotaBytes` (default 1 GB), dapat diubah per pengguna di panel admin. Setiap email menyimpan ukuran mentah + lampiran dan dipakai untuk menghitung pemakaian.

---

## Keamanan

- **Sanitasi HTML** dengan `sanitize-html` (whitelist ketat: tanpa script, iframe, object, form, style berbahaya, URL `javascript:`/`data:` berbahaya). HTML dirender dalam `iframe sandbox=""` via `srcdoc`; dokumen dikirim sebagai `text/plain` dengan CSP internal (`default-src 'none'`), gambar remote hanya diizinkan setelah persetujuan eksplisit pengguna.
- **Lampiran** selalu `Content-Disposition: attachment`, `Content-Type: application/octet-stream`, `X-Content-Type-Options: nosniff`; nama file disanitasi; ukuran inline image dibatasi 2 MB dan diverifikasi magic bytes.
- **Autentikasi hasil email**: hanya header `Authentication-Results` **pertama** dari `mx.cloudflare.net` yang dipakai untuk badge SPF/DKIM/DMARC.
- **Webhook**: Bearer token timing-safe, rate limit, batas ukuran body keras, validasi Zod, idempoten.
- **Rate limit**: login per IP + per email, webhook, undangan (GET 30/menit, POST 10/menit per IP), disimpan di PostgreSQL.
- **CSRF**: cookie sesi Better Auth `SameSite=Lax` + origin check Better Auth; mutasi hanya via `POST/PATCH/DELETE` JSON.
- **Header keamanan** (CSP, `X-Frame-Options: DENY`, `X-Content-Type-Options`, HSTS, Referrer-Policy, Permissions-Policy, COOP/CORP) di `next.config.ts`.
- **Isolasi data**: setiap query email/label/aturan/lampiran/klaim dibatasi pemilik; endpoint admin memeriksa peran di server; tidak ada kebocoran email tak terklaim ke pengguna.
- **Log**: tidak mencatat isi email, token undangan, kata sandi, atau secret; error diringkas.
- **Storage**: kunci file divalidasi agar tidak keluar dari root (`path traversal`); nama file unduhan disanitasi.
- **Audit log** untuk tindakan admin (tanpa isi email/secret).

---

## Pengujian

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

Test integrasi membutuhkan PostgreSQL. Isi `DATABASE_URL_TEST` di `.env` (test menimpa `DATABASE_URL` dengan nilai ini dan memakai storage sementara `./.test-storage`), lalu jalankan migrasi pada database test:

```bash
# contoh dengan Docker
docker exec -i webmail-pg createdb -U webmail webmail_test
DATABASE_URL=postgres://webmail:postgres@localhost:5432/webmail_test npm run db:migrate
```

Cakupan test (60+ kasus):
- `tests/webhook.test.ts` — autentikasi webhook, validasi payload, batas ukuran, idempotensi & duplikat konkuren.
- `tests/parser.test.ts` — parsing MIME, lampiran, HTML/teks, sanitasi, autentikasi header.
- `tests/sanitize.test.ts` — sanitasi HTML, `cid:`, blokir gambar, dokumen iframe aman.
- `tests/isolation.test.ts` — isolasi email/label/lampiran/.eml/HTML antar pengguna, plus addressing, penerima dari envelope, retensi.
- `tests/admin.test.ts` — peran admin, undangan & registrasi, domain/alamat/klaim, aturan, pencarian, antrean job, aksi massal, audit.
- `tests/lib.test.ts` — utilitas (normalisasi alamat, kripto, pencarian, format, dsb.).

Jika database test tidak tersedia, test integrasi dilewati otomatis (`describe.skipIf`).

---

## Deploy produksi

1. Siapkan PostgreSQL terkelola (atau container `db` compose) dan bucket S3/R2 (disarankan untuk multi-instance).
2. Set environment produksi: `DATABASE_URL`, `BETTER_AUTH_SECRET` acak ≥32 karakter, `BETTER_AUTH_URL=https://mail.domainanda.id`, `WEBHOOK_SECRET` acak, kredensial storage. Jangan pernah pakai nilai contoh.
3. Build dan jalankan:
   - **Docker Compose**: `docker compose up -d --build`, lalu `docker compose run --rm app npm run seed` sekali.
   - **Manual**: `npm ci && npm run build && npm run db:migrate`, jalankan `node .next/standalone/server.js` (salin `.next/static` & `public` sesuai output standalone) dan proses terpisah `npm run worker`. Gunakan process manager (systemd/PM2/container) agar worker selalu hidup.
4. Pasang reverse proxy TLS di depan port 3000 (`BETTER_AUTH_URL` harus HTTPS), arahkan `POST /api/webhooks/email` dari Cloudflare Worker ke URL publik.
5. Setelah login admin pertama, buat domain & alamat di `/admin`, lalu uji dengan `npm run send-test-webhook` (arahkan `--url` ke URL publik) atau kirim email sungguhan.
6. Backup database dan storage secara berkala; volume `pgdata` + `storage_data` (atau bucket S3) adalah sumber data utama.

Health check compose memakai `GET /login`. Untuk monitoring, pantau tabel `email_jobs` (job `failed`) dan log worker.

---

## Batasan & catatan

- **Tanpa pengiriman email keluar (SMTP compose)** — aplikasi ini kotak masuk (ingest + baca). `nodemailer` hanya tersedia sebagai dependensi; tidak ada fitur kirim/balas.
- **Cloudflare Email Worker** membatasi ukuran email yang diproses; batas body webhook default 40 MB (naikkan `WEBHOOK_MAX_BYTES` bila perlu, tetapi perhatikan memori proses).
- **Pencarian** memakai stemming Indonesia ringan berbasis aturan (bukan stemming linguistik penuh); hasil terbaik untuk kata umum.
- **Notifikasi browser** memerlukan HTTPS (atau localhost) dan izin pengguna; SSE memakai `pg_notify` + polling fallback, sehingga cocok untuk multi-instance app.
- **Email tidak terklaim** tidak otomatis dihapus kecuali oleh admin atau retensi global; email tersebut tidak terlihat oleh pengguna biasa.
- **Tidak ada auto-create alamat** dari email masuk: alamat harus dibuat admin (atau diklaim lewat persetujuan) agar email terklaim. Email ke alamat tak terdaftar tetap tersimpan sebagai tidak terklaim.
- **Docker Compose** mengekspos port PostgreSQL (`POSTGRES_PORT`, default `5432`) ke host untuk kemudahan; di produksi hapus pemetaan port tersebut atau batasi firewall.
- Migrasi memakai `drizzle-kit generate`; selalu tinjau SQL di `drizzle/` sebelum menjalankan `db:migrate` di produksi.
