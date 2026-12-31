import { handleApiError, requireApiUser } from "@/lib/api";
import { SSE_KEEPALIVE_MS, SSE_PING, createListener, type InboxNotification } from "@/lib/notify";

export async function GET(request: Request) {
  try {
    const user = await requireApiUser();
    const encoder = new TextEncoder();

    let listener: Awaited<ReturnType<typeof createListener>> | null = null;
    let ping: ReturnType<typeof setInterval> | null = null;

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (event: string, data: unknown) => {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        };
        const closeAll = async () => {
          if (ping) clearInterval(ping);
          ping = null;
          if (listener) {
            await listener.close().catch(() => undefined);
            listener = null;
          }
        };

        send("ready", { at: new Date().toISOString() });
        controller.enqueue(encoder.encode(SSE_PING));
        ping = setInterval(() => {
          try {
            controller.enqueue(encoder.encode(SSE_PING));
          } catch {
            void closeAll();
          }
        }, SSE_KEEPALIVE_MS);

        request.signal.addEventListener("abort", () => {
          void closeAll();
          try {
            controller.close();
          } catch {
            // sudah tertutup
          }
        });

        try {
          listener = await createListener((n: InboxNotification) => {
            // Isolasi: hanya kirim notifikasi milik user ini.
            if (n.ownerUserId !== user.id) return;
            try {
              send("new-email", {
                emailId: n.emailId,
                subject: n.subject,
                fromName: n.fromName,
                fromAddr: n.fromAddr,
                snippet: n.snippet,
                receivedAt: n.receivedAt,
              });
            } catch {
              void closeAll();
            }
          });
        } catch {
          // Tanpa listener, stream tetap hidup via keep-alive; klien akan
          // terhubung ulang otomatis.
        }
      },
      async cancel() {
        if (ping) clearInterval(ping);
        if (listener) await listener.close().catch(() => undefined);
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (err) {
    return handleApiError(err, "GET /api/emails/events");
  }
}
