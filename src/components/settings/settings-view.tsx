"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import useSWR, { useSWRConfig } from "swr";
import { toast } from "sonner";
import { Check, Loader2, Plus, ShieldCheck, Trash2 } from "lucide-react";

import { authClient } from "@/lib/auth-client";
import { apiFetch, errorMessage } from "@/lib/client";
import { formatDateTime } from "@/lib/format";
import type { LabelRow, MeData, MyAddressesResponse, RuleRow } from "@/lib/ui-types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const TABS = ["addresses", "rules", "labels", "account"] as const;
type SettingsTab = (typeof TABS)[number];

function TabShell({
  value,
  title,
  description,
  children,
}: {
  value: string;
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <TabsContent value={value} className="mt-4">
      <Card>
        <CardHeader>
          <CardTitle>{title}</CardTitle>
          <CardDescription>{description}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">{children}</CardContent>
      </Card>
    </TabsContent>
  );
}

function AddressesTab() {
  const { data, error, isLoading, mutate } = useSWR<MyAddressesResponse>(
    "/api/addresses/mine",
    (url: string) => apiFetch<MyAddressesResponse>(url),
  );
  const [busyId, setBusyId] = useState<string | null>(null);

  async function requestClaim(id: string) {
    setBusyId(id);
    try {
      await apiFetch("/api/addresses/mine", { method: "POST", body: JSON.stringify({ addressId: id }) });
      toast.success("Permintaan klaim dikirim. Menunggu persetujuan admin.");
      await mutate();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  }

  if (isLoading) return <Skeleton className="h-32 w-full" />;
  if (error) return <p className="text-sm text-destructive">Gagal memuat alamat.</p>;
  if (!data) return null;

  const statusLabel: Record<string, string> = {
    pending: "Menunggu",
    approved: "Disetujui",
    rejected: "Ditolak",
  };

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h3 className="text-sm font-semibold">Alamat milik saya</h3>
        {data.addresses.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Anda belum memiliki alamat email. Ajukan klaim alamat yang tersedia di bawah atau minta admin
            menetapkan alamat untuk Anda.
          </p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {data.addresses.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-2 px-3 py-2.5 text-sm">
                <span className="font-medium">{a.address}</span>
                {!a.domainActive ? <Badge variant="destructive">Domain nonaktif</Badge> : null}
                {a.displayName ? (
                  <span className="text-xs text-muted-foreground">({a.displayName})</span>
                ) : null}
                <span className="ml-auto text-xs text-muted-foreground">{a.emailCount} email</span>
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs text-muted-foreground">
          Plus addressing didukung: email ke <code>alamat+tag@domain</code> otomatis masuk ke alamat{" "}
          <code>alamat@domain</code>.
        </p>
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-semibold">Ajukan klaim alamat</h3>
        {data.claimable.length === 0 ? (
          <p className="text-sm text-muted-foreground">Tidak ada alamat tersedia untuk diklaim saat ini.</p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {data.claimable.map((a) => (
              <li key={a.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                <span>{a.address}</span>
                {a.requested ? (
                  <Badge variant="secondary" className="ml-auto">
                    Menunggu persetujuan
                  </Badge>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    className="ml-auto"
                    disabled={busyId === a.id}
                    onClick={() => void requestClaim(a.id)}
                  >
                    {busyId === a.id ? <Loader2 className="animate-spin" /> : null}
                    Ajukan klaim
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {data.claims.length > 0 ? (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">Riwayat pengajuan</h3>
          <ul className="divide-y rounded-lg border text-sm">
            {data.claims.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                <span>{c.address}</span>
                <Badge variant={c.status === "approved" ? "default" : c.status === "rejected" ? "destructive" : "secondary"}>
                  {statusLabel[c.status] ?? c.status}
                </Badge>
                <span className="ml-auto text-xs text-muted-foreground">
                  Diajukan {formatDateTime(c.createdAt)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function RulesTab() {
  const { data, isLoading, mutate } = useSWR<{ rules: RuleRow[] }>(
    "/api/rules",
    (url: string) => apiFetch<{ rules: RuleRow[] }>(url),
  );
  const { data: me } = useSWR<MeData>("/api/me", (url: string) => apiFetch<MeData>(url));
  const [name, setName] = useState("");
  const [field, setField] = useState<"from" | "subject">("from");
  const [pattern, setPattern] = useState("");
  const [action, setAction] = useState<"label" | "archive" | "trash">("label");
  const [labelId, setLabelId] = useState("");
  const [saving, setSaving] = useState(false);

  const labels = me?.labels ?? [];

  async function createRule(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch("/api/rules", {
        method: "POST",
        body: JSON.stringify({
          name: name.trim(),
          field,
          pattern: pattern.trim(),
          action,
          labelId: action === "label" ? labelId || null : null,
        }),
      });
      toast.success("Aturan dibuat");
      setName("");
      setPattern("");
      setAction("label");
      setLabelId("");
      await mutate();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function toggleRule(rule: RuleRow, isActive: boolean) {
    try {
      await apiFetch("/api/rules", {
        method: "PATCH",
        body: JSON.stringify({ id: rule.id, isActive }),
      });
      await mutate();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  async function deleteRule(id: string) {
    if (!confirm("Hapus aturan ini?")) return;
    try {
      await apiFetch(`/api/rules?id=${id}`, { method: "DELETE" });
      await mutate();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  const labelName = (id: string | null) => labels.find((l) => l.id === id)?.name ?? "—";

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        Aturan dijalankan otomatis saat email baru selesai diproses. Pola dicocokkan tanpa membedakan huruf
        besar/kecil pada pengirim (<code>from</code>) atau subjek (<code>subject</code>).
      </p>

      <form onSubmit={createRule} className="grid gap-3 rounded-lg border bg-muted/30 p-4 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="rule-name" className="text-xs">
            Nama aturan
          </Label>
          <Input
            id="rule-name"
            required
            maxLength={100}
            placeholder="Mis. Email dari bank"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="rule-field" className="text-xs">
            Cocokkan pada
          </Label>
          <select
            id="rule-field"
            value={field}
            onChange={(e) => setField(e.target.value as "from" | "subject")}
            className="h-9 w-full rounded-lg border bg-background px-2 text-sm"
          >
            <option value="from">Pengirim (from)</option>
            <option value="subject">Subjek (subject)</option>
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="rule-pattern" className="text-xs">
            Pola (mengandung / berisi)
          </Label>
          <Input
            id="rule-pattern"
            required
            maxLength={200}
            placeholder="bank.example"
            value={pattern}
            onChange={(e) => setPattern(e.target.value)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="rule-action" className="text-xs">
            Aksi
          </Label>
          <select
            id="rule-action"
            value={action}
            onChange={(e) => setAction(e.target.value as "label" | "archive" | "trash")}
            className="h-9 w-full rounded-lg border bg-background px-2 text-sm"
          >
            <option value="label">Beri label</option>
            <option value="archive">Arsipkan</option>
            <option value="trash">Pindahkan ke sampah</option>
          </select>
        </div>
        {action === "label" ? (
          <div className="space-y-1">
            <Label htmlFor="rule-label" className="text-xs">
              Label
            </Label>
            <select
              id="rule-label"
              required
              value={labelId}
              onChange={(e) => setLabelId(e.target.value)}
              className="h-9 w-full rounded-lg border bg-background px-2 text-sm"
            >
              <option value="">Pilih label…</option>
              {labels.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        <div className="flex items-end sm:col-span-2">
          <Button type="submit" disabled={saving || (action === "label" && !labelId)}>
            {saving ? <Loader2 className="animate-spin" /> : <Plus className="size-4" />}
            Tambah aturan
          </Button>
        </div>
      </form>

      {isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : !data?.rules.length ? (
        <p className="text-sm text-muted-foreground">Belum ada aturan otomatis.</p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {data.rules.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-3 px-3 py-3 text-sm">
              <Switch checked={r.isActive} onCheckedChange={(v) => void toggleRule(r, v)} aria-label="Aktifkan aturan" />
              <div className="min-w-0 flex-1">
                <p className="font-medium">{r.name}</p>
                <p className="text-xs text-muted-foreground">
                  Jika <code>{r.field}</code> mengandung <code>{r.pattern}</code> →{" "}
                  {r.action === "label" ? `label "${labelName(r.labelId)}"` : r.action === "archive" ? "arsipkan" : "sampah"}
                </p>
              </div>
              <Button variant="ghost" size="icon-sm" onClick={() => void deleteRule(r.id)} aria-label="Hapus aturan">
                <Trash2 className="size-4 text-destructive" />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function LabelsTab() {
  const { data, isLoading, mutate } = useSWR<{ labels: LabelRow[] }>(
    "/api/labels",
    (url: string) => apiFetch<{ labels: LabelRow[] }>(url),
  );
  const { mutate: globalMutate } = useSWRConfig();
  const [name, setName] = useState("");
  const [color, setColor] = useState("#2563eb");
  const [saving, setSaving] = useState(false);

  async function reload() {
    await Promise.all([mutate(), globalMutate("/api/me")]);
  }

  async function createLabel(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch("/api/labels", { method: "POST", body: JSON.stringify({ name: name.trim(), color }) });
      toast.success("Label dibuat");
      setName("");
      await reload();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function updateLabel(l: LabelRow, patch: { name?: string; color?: string }) {
    try {
      await apiFetch("/api/labels", {
        method: "PATCH",
        body: JSON.stringify({ id: l.id, name: patch.name ?? l.name, color: patch.color ?? l.color }),
      });
      await reload();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  async function deleteLabel(id: string) {
    if (!confirm("Hapus label ini? Label akan dilepas dari semua email.")) return;
    try {
      await apiFetch(`/api/labels?id=${id}`, { method: "DELETE" });
      await reload();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  return (
    <div className="space-y-6">
      <form onSubmit={createLabel} className="flex flex-wrap items-end gap-3 rounded-lg border bg-muted/30 p-4">
        <div className="min-w-48 flex-1 space-y-1">
          <Label htmlFor="label-name" className="text-xs">
            Nama label
          </Label>
          <Input
            id="label-name"
            required
            maxLength={64}
            placeholder="Mis. Pekerjaan"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="label-color" className="text-xs">
            Warna
          </Label>
          <input
            id="label-color"
            type="color"
            value={color}
            onChange={(e) => setColor(e.target.value)}
            className="h-9 w-14 cursor-pointer rounded-lg border bg-background p-1"
          />
        </div>
        <Button type="submit" disabled={saving}>
          {saving ? <Loader2 className="animate-spin" /> : <Plus className="size-4" />}
          Tambah label
        </Button>
      </form>

      {isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : !data?.labels.length ? (
        <p className="text-sm text-muted-foreground">Belum ada label.</p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {data.labels.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5 text-sm">
              <input
                type="color"
                aria-label={`Warna ${l.name}`}
                value={l.color}
                onChange={(e) => void updateLabel(l, { color: e.target.value })}
                className="size-7 cursor-pointer rounded border bg-background p-0.5"
              />
              <span className="min-w-0 flex-1 truncate font-medium">{l.name}</span>
              <Button variant="ghost" size="icon-sm" onClick={() => void deleteLabel(l.id)} aria-label="Hapus label">
                <Trash2 className="size-4 text-destructive" />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function AccountTab() {
  const { data: me } = useSWR<MeData>("/api/me", (url: string) => apiFetch<MeData>(url));
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);

  async function changePassword(e: React.FormEvent) {
    e.preventDefault();
    if (next.length < 10) {
      toast.error("Kata sandi baru minimal 10 karakter.");
      return;
    }
    if (next !== confirm) {
      toast.error("Konfirmasi kata sandi tidak cocok.");
      return;
    }
    setBusy(true);
    try {
      const result = await authClient.changePassword({
        currentPassword: current,
        newPassword: next,
        revokeOtherSessions: true,
      });
      if (result.error) {
        toast.error(result.error.message ?? "Gagal mengubah kata sandi");
        return;
      }
      toast.success("Kata sandi diperbarui");
      setCurrent("");
      setNext("");
      setConfirm("");
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      {me ? (
        <dl className="grid gap-x-4 gap-y-2 rounded-lg border bg-muted/30 p-4 text-sm sm:grid-cols-[140px_1fr]">
          <dt className="text-muted-foreground">Nama</dt>
          <dd className="font-medium">{me.user.name}</dd>
          <dt className="text-muted-foreground">Email</dt>
          <dd>{me.user.email}</dd>
          <dt className="text-muted-foreground">Peran</dt>
          <dd className="flex items-center gap-1.5">
            {me.user.role === "admin" ? <ShieldCheck className="size-4 text-primary" /> : null}
            {me.user.role === "admin" ? "Administrator" : "Pengguna"}
          </dd>
        </dl>
      ) : null}

      <form onSubmit={changePassword} className="max-w-sm space-y-3">
        <h3 className="text-sm font-semibold">Ubah kata sandi</h3>
        <div className="space-y-1">
          <Label htmlFor="current-password" className="text-xs">
            Kata sandi saat ini
          </Label>
          <Input
            id="current-password"
            type="password"
            autoComplete="current-password"
            required
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="new-password" className="text-xs">
            Kata sandi baru (min. 10 karakter)
          </Label>
          <Input
            id="new-password"
            type="password"
            autoComplete="new-password"
            required
            minLength={10}
            value={next}
            onChange={(e) => setNext(e.target.value)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="confirm-password" className="text-xs">
            Ulangi kata sandi baru
          </Label>
          <Input
            id="confirm-password"
            type="password"
            autoComplete="new-password"
            required
            minLength={10}
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
          />
        </div>
        <Button type="submit" disabled={busy}>
          {busy ? <Loader2 className="animate-spin" /> : <Check className="size-4" />}
          Simpan kata sandi
        </Button>
      </form>
    </div>
  );
}

export function SettingsView() {
  const searchParams = useSearchParams();
  const raw = searchParams.get("tab") ?? "addresses";
  const initial: SettingsTab = (TABS as readonly string[]).includes(raw) ? (raw as SettingsTab) : "addresses";
  const [tab, setTab] = useState<SettingsTab>(initial);

  function onTabChange(v: string) {
    const next = (TABS as readonly string[]).includes(v) ? (v as SettingsTab) : "addresses";
    setTab(next);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", next);
    window.history.replaceState(null, "", url);
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-4xl space-y-4 p-4 md:p-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Pengaturan</h1>
          <p className="text-sm text-muted-foreground">
            Kelola alamat, aturan otomatis, label, dan keamanan akun Anda.
          </p>
        </div>
        <Tabs value={tab} onValueChange={onTabChange}>
          <TabsList className="flex-wrap">
            <TabsTrigger value="addresses">Alamat & klaim</TabsTrigger>
            <TabsTrigger value="rules">Aturan otomatis</TabsTrigger>
            <TabsTrigger value="labels">Label</TabsTrigger>
            <TabsTrigger value="account">Akun</TabsTrigger>
          </TabsList>

          <TabShell
            value="addresses"
            title="Alamat email"
            description="Alamat yang dapat menerima email untuk Anda. Klaim alamat tersedia membutuhkan persetujuan admin."
          >
            <AddressesTab />
          </TabShell>
          <TabShell
            value="rules"
            title="Aturan otomatis"
            description="Terapkan label, arsip, atau sampah secara otomatis untuk email masuk."
          >
            <RulesTab />
          </TabShell>
          <TabShell value="labels" title="Label" description="Label pribadi untuk mengelompokkan email Anda.">
            <LabelsTab />
          </TabShell>
          <TabShell value="account" title="Akun & keamanan" description="Informasi akun dan perubahan kata sandi.">
            <AccountTab />
          </TabShell>
        </Tabs>
      </div>
    </div>
  );
}
