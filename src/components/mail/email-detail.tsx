"use client";

import { useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import {
  Archive,
  ArrowLeft,
  ArrowUpRight,
  Check,
  Download,
  FileText,
  ImageOff,
  Mail,
  MailOpen,
  Paperclip,
  RotateCcw,
  Star,
  Tag,
  Trash2,
} from "lucide-react";

import { apiFetch, errorMessage } from "@/lib/client";
import { formatBytes, formatDateTime } from "@/lib/format";
import type { EmailDetail, LabelRow } from "@/lib/ui-types";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

function authVariant(v: string | null): "default" | "secondary" | "destructive" | "outline" {
  if (v === "pass") return "default";
  if (v === "fail" || v === "softfail" || v === "permerror") return "destructive";
  if (v === "none" || v === "unknown" || !v) return "outline";
  return "secondary";
}

function formatAddrs(v: unknown): string {
  if (Array.isArray(v)) {
    return v
      .map((item) => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object") {
          const o = item as { name?: string; address?: string };
          if (o.name && o.address) return `${o.name} <${o.address}>`;
          return o.address ?? "";
        }
        return "";
      })
      .filter(Boolean)
      .join(", ");
  }
  return typeof v === "string" ? v : "";
}

export function EmailDetailView({
  id,
  labels,
  onChanged,
  onClose,
}: {
  id: string;
  labels: LabelRow[];
  onChanged: () => void | Promise<void>;
  onClose: () => void;
}) {
  const { data: email, error, isLoading, mutate } = useSWR<EmailDetail>(
    `/api/emails/${id}`,
    (url: string) => apiFetch<EmailDetail>(url),
  );
  const [showImages, setShowImages] = useState(false);
  const [tab, setTab] = useState("html");
  const [busy, setBusy] = useState(false);

  const htmlKey =
    email?.htmlBody && tab === "html"
      ? `/api/emails/${id}/html?images=${showImages ? 1 : 0}`
      : null;
  const { data: htmlDoc, isLoading: htmlLoading } = useSWR<string>(htmlKey, async (url: string) => {
    const res = await fetch(url, { credentials: "same-origin" });
    const text = await res.text();
    if (!res.ok) throw new Error("Gagal memuat isi email");
    return text;
  });

  async function act(action: string, extra: Record<string, unknown> = {}) {
    setBusy(true);
    try {
      await apiFetch("/api/emails/actions", {
        method: "POST",
        body: JSON.stringify({ action, ids: [id], ...extra }),
      });
      await Promise.all([mutate(), onChanged()]);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (error) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="text-sm text-muted-foreground">Email tidak ditemukan atau tidak dapat diakses.</p>
        <Button variant="outline" size="sm" onClick={onClose}>
          Kembali
        </Button>
      </div>
    );
  }

  if (isLoading || !email) {
    return (
      <div className="space-y-4 p-5">
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="h-4 w-1/3" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  const hasLabel = (labelId: string) => email.labels.some((l) => l.id === labelId);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-1 border-b px-3 py-2">
        <Button variant="ghost" size="icon-sm" className="md:hidden" onClick={onClose} aria-label="Kembali">
          <ArrowLeft className="size-4" />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          disabled={busy}
          onClick={() => act(email.starred ? "unstar" : "star")}
          aria-label={email.starred ? "Hapus bintang" : "Beri bintang"}
          title="Bintang (s)"
        >
          <Star className={cn("size-4", email.starred && "fill-amber-400 text-amber-400")} />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          disabled={busy}
          onClick={() => act(email.seen ? "unread" : "read")}
          aria-label={email.seen ? "Tandai belum dibaca" : "Tandai dibaca"}
          title="Belum dibaca (u)"
        >
          {email.seen ? <Mail className="size-4" /> : <MailOpen className="size-4" />}
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          disabled={busy}
          onClick={() => act(email.archived ? "unarchive" : "archive")}
          aria-label={email.archived ? "Keluarkan dari arsip" : "Arsipkan"}
          title="Arsip (e)"
        >
          {email.archived ? <RotateCcw className="size-4" /> : <Archive className="size-4" />}
        </Button>
        {email.trashed ? (
          <>
            <Button
              variant="ghost"
              size="icon-sm"
              disabled={busy}
              onClick={() => act("restore")}
              aria-label="Kembalikan dari sampah"
              title="Kembalikan"
            >
              <RotateCcw className="size-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              disabled={busy}
              onClick={() => {
                if (confirm("Hapus email ini secara permanen?")) {
                  void apiFetch("/api/emails/delete", {
                    method: "POST",
                    body: JSON.stringify({ ids: [id] }),
                  }).then(onChanged);
                }
              }}
              aria-label="Hapus permanen"
              title="Hapus permanen"
            >
              <Trash2 className="size-4 text-destructive" />
            </Button>
          </>
        ) : (
          <Button
            variant="ghost"
            size="icon-sm"
            disabled={busy}
            onClick={() => act("trash")}
            aria-label="Pindahkan ke sampah"
            title="Sampah (#)"
          >
            <Trash2 className="size-4" />
          </Button>
        )}

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label="Label" title="Label">
              <Tag className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-56">
            <DropdownMenuLabel>Label</DropdownMenuLabel>
            {labels.length === 0 ? (
              <DropdownMenuItem disabled>Belum ada label</DropdownMenuItem>
            ) : (
              labels.map((l) => (
                <DropdownMenuItem
                  key={l.id}
                  onClick={() => act(hasLabel(l.id) ? "unlabel" : "label", { labelIds: [l.id] })}
                >
                  <span className="size-2.5 rounded-full" style={{ backgroundColor: l.color }} />
                  <span className="flex-1 truncate">{l.name}</span>
                  {hasLabel(l.id) ? <Check className="size-4" /> : null}
                </DropdownMenuItem>
              ))
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <a href="/settings?tab=labels">Kelola label…</a>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        <div className="ml-auto flex items-center gap-1">
          <Button variant="outline" size="sm" asChild>
            <a href={`/api/emails/${id}/eml`} download>
              <Download className="size-4" />
              <span className="hidden sm:inline">.eml</span>
            </a>
          </Button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="space-y-4 p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <h1 className="text-xl font-semibold leading-snug tracking-tight">
              {email.subject || "(tanpa subjek)"}
            </h1>
            <div className="flex flex-wrap gap-1.5">
              {email.labels.map((l) => (
                <Badge key={l.id} variant="outline" className="gap-1">
                  <span className="size-2 rounded-full" style={{ backgroundColor: l.color }} />
                  {l.name}
                </Badge>
              ))}
            </div>
          </div>

          <div className="rounded-lg border bg-muted/30 p-3 text-sm">
            <div className="flex flex-wrap items-start gap-3">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold uppercase text-primary">
                {(email.fromName || email.fromAddr || "?").slice(0, 2)}
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="font-medium">{email.fromName || email.fromAddr}</span>
                  <span className="text-xs text-muted-foreground">&lt;{email.fromAddr}&gt;</span>
                </div>
                <div className="text-xs text-muted-foreground">
                  <p>
                    Kepada: <span className="text-foreground">{formatAddrs(email.toAddrs) || email.address}</span>
                  </p>
                  {formatAddrs(email.ccAddrs) ? (
                    <p>
                      Cc: <span className="text-foreground">{formatAddrs(email.ccAddrs)}</span>
                    </p>
                  ) : null}
                  <p>
                    {formatDateTime(email.receivedAt)} · {email.address} · {formatBytes(email.rawSize)}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1">
                <AuthBadge label="SPF" value={email.auth.spf} />
                <AuthBadge label="DKIM" value={email.auth.dkim} />
                <AuthBadge label="DMARC" value={email.auth.dmarc} />
              </div>
            </div>
          </div>

          {email.attachments.length > 0 ? (
            <div className="space-y-2">
              <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <Paperclip className="size-3.5" /> Lampiran ({email.attachments.length})
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                {email.attachments.map((a) => (
                  <a
                    key={a.id}
                    href={`/api/attachments/${a.id}`}
                    className="flex items-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm transition-colors hover:bg-muted"
                    download
                  >
                    <FileText className="size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate" title={a.filename}>
                      {a.filename}
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground">{formatBytes(a.size)}</span>
                    <Download className="size-3.5 shrink-0 text-muted-foreground" />
                  </a>
                ))}
              </div>
            </div>
          ) : null}

          <Tabs value={tab} onValueChange={setTab}>
            <TabsList>
              <TabsTrigger value="html" disabled={!email.htmlBody}>
                HTML
              </TabsTrigger>
              <TabsTrigger value="text">Teks</TabsTrigger>
              <TabsTrigger value="headers">Header</TabsTrigger>
            </TabsList>

            <TabsContent value="html" className="mt-2">
              {email.htmlBody ? (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-xs">
                    <span className="flex items-center gap-1.5 text-muted-foreground">
                      {showImages ? (
                        <>
                          <Mail className="size-3.5" /> Gambar eksternal ditampilkan. Pengirim dapat melihat
                          bahwa email dibuka.
                        </>
                      ) : (
                        <>
                          <ImageOff className="size-3.5" /> Gambar eksternal diblokir demi privasi Anda.
                        </>
                      )}
                    </span>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setShowImages((v) => !v)}
                    >
                      {showImages ? "Blokir gambar" : "Tampilkan gambar"}
                    </Button>
                  </div>
                  {htmlLoading || !htmlDoc ? (
                    <Skeleton className="h-72 w-full" />
                  ) : (
                    <iframe
                      title="Isi email"
                      sandbox=""
                      srcDoc={htmlDoc}
                      referrerPolicy="no-referrer"
                      className="h-[60vh] min-h-72 w-full rounded-lg border bg-white"
                    />
                  )}
                </div>
              ) : (
                <p className="py-4 text-sm text-muted-foreground">Email ini tidak memiliki versi HTML.</p>
              )}
            </TabsContent>

            <TabsContent value="text" className="mt-2">
              <pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap break-words rounded-lg border bg-card p-4 font-mono text-sm">
                {email.textBody || "(tidak ada isi teks)"}
              </pre>
            </TabsContent>

            <TabsContent value="headers" className="mt-2">
              <div className="space-y-4">
                <dl className="grid gap-x-4 gap-y-1 rounded-lg border bg-card p-4 text-sm sm:grid-cols-[140px_1fr]">
                  <dt className="text-muted-foreground">Message-ID</dt>
                  <dd className="break-all font-mono text-xs">{email.messageId ?? "—"}</dd>
                  <dt className="text-muted-foreground">Reply-To</dt>
                  <dd className="break-all font-mono text-xs">{email.replyTo ?? "—"}</dd>
                  <dt className="text-muted-foreground">In-Reply-To</dt>
                  <dd className="break-all font-mono text-xs">{email.inReplyTo ?? "—"}</dd>
                  <dt className="text-muted-foreground">Alamat penerima</dt>
                  <dd className="break-all font-mono text-xs">{email.address}</dd>
                </dl>
                <div className="divide-y rounded-lg border bg-card text-xs">
                  {email.headers.map((h, i) => (
                    <div key={`${h.name}-${i}`} className="grid gap-1 px-3 py-2 sm:grid-cols-[180px_1fr]">
                      <span className="font-mono font-semibold text-muted-foreground">{h.name}</span>
                      <span className="break-all font-mono">{h.value}</span>
                    </div>
                  ))}
                </div>
              </div>
            </TabsContent>
          </Tabs>

          <div className="flex items-center gap-1 pt-2 text-xs text-muted-foreground">
            <ArrowUpRight className="size-3.5" />
            HTML email ditampilkan di iframe terisolasi tanpa script dan tanpa akses ke sesi Anda.
          </div>
        </div>
      </div>
    </div>
  );
}

function AuthBadge({ label, value }: { label: string; value: string | null }) {
  return (
    <Badge variant={authVariant(value)} title={`${label}: ${value ?? "tidak diketahui"}`}>
      {label} {value ?? "?"}
    </Badge>
  );
}
