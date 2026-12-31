# Rencana: Webmail Inbox Multi-User

## Ringkasan

Aplikasi webmail self-host. Cloudflare Email Worker mengirim email mentah (base64) ke
`POST /api/webhooks/email`. Aplikasi menyimpan mentah ke storage (FS/S3), menaruh job di
antrean PostgreSQL, membalas 200 (timeout pengirim 15 detik). Worker job terpisah
mengambil job dan mem-parse MIME, menyimpan metadata + teks ke PostgreSQL, lampiran ke
storage, dan mengekstrak thread + hasil autentikasi email.

## Arsitektur

```
Cloudflare Email Worker
        │  POST /api/webhooks/email  (Bearer WEBHOOK_SECRET)
        ▼
  ┌─────────────────┐        ┌──────────────────────┐
  │  Next.js (app)  │───────▶│  PostgreSQL          │
  │  route handlers │        │  metadata + queue    │
  │  + UI (RSC)     │        │  + full-text search  │
  └────────┬────────┘        └──────────┬───────────┘
           │ SSE                        │ FOR UPDATE SKIP LOCKED
           │                     ┌──────▼───────────┐
           └────────────────────▶│  Worker (node)   │
                                 │  parser + MIME   │
                                 └──────┬───────────┘
                                        │
                                 ┌──────▼───────────┐
                                 │ Storage (FS/S3)  │
                                 └──────────────────┘
```

Tiga proses (docker compose): `app` (Next.js), `worker` (pemroses job + retensi),
`db` (PostgreSQL). Semua berbagi satu volume storage pada target self-host.

## Alur webhook (kritis)

1. Rate limit per IP (sliding window di PostgreSQL).
2. Timing-safe compare `Authorization: Bearer <WEBHOOK_SECRET>` → 401 bila gagal.
3. Baca body dengan batas 40 MB (`request.text()` fatal bila over; guard manual).
4. Zod parse payload. Gagal → 400.
5. Hitung `dedupe_hash = sha256(rawBytes || "\n" || envelope.to)`.
6. `INSERT ... ON CONFLICT (dedupe_hash) DO NOTHING` → jika bentrok: 200 `{duplicate:true}`.
7. Simpan `raw.eml` ke storage, buat `email_jobs` (type=`ingest`, status=`pending`).
8. Balas 200 segera.

Penerima diambil **hanya** dari `envelope.to` (termasuk plus addressing). Bila alamat
tidak terdaftar → email masuk `unclaimed` (terlihat hanya admin).

## Skema database

Semua tabel di `src/db/schema`. Lihat detail kolom pada kode; ringkas:

- **user, session, account, verification** — Better Auth.
- **domains**: `name` unik, `is_active`.
- **addresses**: `domain_id`, `local_part`, `user_id` (nullable = tidak terklaim), `display_name`, unik pada `(domain_id, local_part)`.
- **emails**: `address_id`, `owner_user_id`, `message_id`, `thread_id`, `subject`, `from_addr`,
  `to_addrs[]`, `cc`, `text_body`, `storage_key`, `size`, `received_at`, `seen`, `starred`,
  `archived`, `spam`, `trashed_at`, `spf/dkim/dmarc`, `has_attachment`, `dedupe_hash` unik,
  kolom tsvector `search_tsv` (di-generate lewat trigger).
- **attachments**: `email_id`, `filename`, `content_type`, `size`, `storage_key`, `content_id`.
- **email_headers**: `email_id`, `name`, `value`, `ord`.
- **labels** + **email_labels**.
- **rules**: per user, match `from`/`subject`, aksi label/arsip/hapus.
- **email_jobs**: `type`, `payload`, `status`, `attempts`, `max_attempts`, `run_at`, `last_error`. Index antrean `(status, run_at)`.
- **audit_logs**: `actor_id`, `action`, `target`, `meta`, `ip`, `created_at`.
- **rate_limits**: `key`, `window_start`, `count`.
- **invitations**: `email`, `token`, `role`, `expires_at`, `used_at`.
- **settings** (key/value) untuk kuota + retensi default.

## Struktur folder

```
src/
  app/
    (auth)/login/page.tsx
    (app)/inbox/... , admin/...
    api/auth/[...all]/route.ts
    api/webhooks/email/route.ts
    api/emails/.. (list, detail, actions, events SSE, .eml, attachments)
    api/admin/..
  components/ui/...        (shadcn/ui)
  components/...           (inbox, admin, email viewer)
  db/                      schema + client + queries
  lib/                     auth, storage, crypto, mail parser, sanitize, rate limit,
                           rules, thread, logger
  worker/                  runner antrean
drizzle/                   migrasi SQL
scripts/                   seed, send-test-webhook, create-admin
tests/                     vitest
```

## Tahapan

1. **Fondasi** — Next.js, TS strict, Tailwind, shadcn/ui, Drizzle schema + migrasi, docker compose.
2. **Auth** — Better Auth (email+password, sesi DB), seed admin, undangan, RBAC helper, rate limit login, security header+CSP.
3. **Webhook + parser** — endpoint, dedupe, antrean, worker ingest, MIME parse, storage, SPF/DKIM/DMARC, unclaimed, rules, thread.
4. **Inbox** — daftar + cursor pagination, search/filter, aksi massal, label, detail (HTML sandbox + teks + header + auth hasil + .eml), lampiran, SSE, notifikasi, shortcut, i18n ID, dark mode.
5. **Admin** — statistik, kelola domain/user/alamat, kuota + retensi, requeue job gagal, audit log.
6. **Test & dokumen** — vitest (auth webhook, idempotensi, parsing, isolasi data), README, `.env.example`, `send-test-webhook`.

Setiap tahap: `tsc --noEmit`, `eslint`, `vitest`, `next build`.

## Keamanan

- HTML email disanitasi (allowlist tag/atribut) lalu dirender di `<iframe sandbox>` tanpa
  `allow-scripts`, lewat `srcDoc`; gambar eksternal diblokir (diganti placeholder) sampai
  user klik "tampilkan gambar".
- Lampiran selalu `Content-Disposition: attachment`, `application/octet-stream` default,
  `X-Content-Type-Options: nosniff`; nama file dibersihkan.
- Hanya `Authentication-Results` pertama dari `mx.cloudflare.net` yang dipercaya.
- Isolasi data: setiap query email difilter `owner_user_id` di server (helper `requireUser`).
- Rate limit login + webhook; CSRF: SameSite=Lax + origin check untuk mutasi; CSP ketat.
- Log: tidak pernah menulis isi email / secret.
