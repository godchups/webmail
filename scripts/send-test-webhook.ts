import "dotenv/config";

import { buildRawEmail, buildWebhookPayload } from "../tests/factories";

/**
 * Kirim email uji ke webhook.
 * Contoh: npm run send-test-webhook -- --to=admin@contoh.id
 * Argumen: --to, --from, --subject, --text, --url, --secret, --raw
 */
function arg(name: string): string | undefined {
  const prefix = `--${name}=`;
  const found = process.argv.find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length) : undefined;
}

async function main() {
  const baseUrl = (arg("url") ?? process.env.BETTER_AUTH_URL ?? "http://localhost:3000").replace(/\/$/, "");
  const secret = arg("secret") ?? process.env.WEBHOOK_SECRET;
  if (!secret) throw new Error("WEBHOOK_SECRET belum diatur (env atau --secret=)");
  const to = arg("to") ?? process.env.TEST_EMAIL_TO ?? process.env.SEED_ADMIN_EMAIL;
  if (!to) throw new Error("Tujuan email belum diatur (--to= atau TEST_EMAIL_TO)");
  const from = arg("from") ?? "pengirim@contoh.id";
  const subject = arg("subject") ?? "Email uji dari send-test-webhook";
  const text =
    arg("text") ??
    "Halo! Ini adalah email uji untuk memverifikasi webhook, antrean worker, dan tampilan kotak masuk.\n\nSalam,\nSkrip uji.";

  const raw =
    arg("raw") !== undefined
      ? Buffer.from(arg("raw")!, "utf8")
      : buildRawEmail({
          from,
          fromName: "Pengirim Uji",
          to,
          subject,
          text,
          html: `<p>${text.replace(/\n/g, "<br>")}</p><p><b>Email uji</b> — HTML aman.</p>`,
          attachments: [
            {
              filename: "contoh.txt",
              contentType: "text/plain",
              data: Buffer.from("Lampiran contoh dari send-test-webhook.\n", "utf8"),
            },
          ],
        });

  const payload = buildWebhookPayload(raw, { from, to });
  console.log(`Mengirim webhook ke ${baseUrl}/api/webhooks/email (to=${to}, raw=${raw.byteLength} byte)…`);
  const res = await fetch(`${baseUrl}/api/webhooks/email`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${secret}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  const body = await res.text();
  console.log(`Status: ${res.status}`);
  console.log(body);
  if (!res.ok) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
