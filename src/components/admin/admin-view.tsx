"use client";

import { useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import {
  AlertTriangle,
  Check,
  Copy,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  UserPlus,
} from "lucide-react";

import { apiFetch, errorMessage } from "@/lib/client";
import { formatBytes, formatDateTime, formatNumber, formatRelativeDate } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const fetcher = <T,>(url: string) => apiFetch<T>(url);

interface SettingsData {
  trashRetentionDays: number;
  inboxRetentionDays: number;
  defaultQuotaBytes: number;
  retentionIntervalMinutes: number;
}

interface JobRow {
  id: string;
  type: string;
  payload: unknown;
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

interface StatsData {
  totalEmails: number;
  unclaimedEmails: number;
  totalUsers: number;
  totalAddresses: number;
  storageRawBytes: number;
  storageAttachmentBytes: number;
  failedJobs: number;
  pendingJobs: number;
  processingJobs: number;
  daily: Array<{ day: string; count: number }>;
  topUsers: Array<{ id: string; email: string; name: string; quotaBytes: number; usedBytes: number; emailCount: number }>;
  settings: SettingsData;
  recentFailedJobs: JobRow[];
}

interface AdminUser {
  id: string;
  name: string;
  email: string;
  role: "admin" | "user";
  storageQuotaBytes: number;
  createdAt: string;
  usedBytes: number;
  emailCount: number;
  addressCount: number;
  addressList: string;
}

interface Invitation {
  id: string;
  email: string;
  role: "admin" | "user";
  expiresAt: string;
  expired: boolean;
  usedAt: string | null;
  createdAt: string;
}

interface DomainRow {
  id: string;
  name: string;
  isActive: boolean;
  createdAt: string;
  addressCount: number;
}

interface AddressRow {
  id: string;
  localPart: string;
  displayName: string | null;
  domainId: string;
  domainName: string;
  domainActive: boolean;
  userId: string | null;
  userName: string | null;
  userEmail: string | null;
  emailCount: number;
  address: string;
}

interface ClaimRow {
  id: string;
  status: string;
  note: string | null;
  createdAt: string;
  userId: string;
  userName: string;
  userEmail: string;
  addressId: string;
  address: string;
  currentOwnerId: string | null;
}

interface UnclaimedItem {
  id: string;
  subject: string;
  fromName: string;
  fromAddr: string;
  envelopeTo: string;
  snippet: string;
  receivedAt: string;
  rawSize: number;
  hasAttachments: boolean;
}

interface AuditItem {
  id: number;
  actorEmail: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  meta: unknown;
  ip: string | null;
  createdAt: string;
}

function Loading() {
  return <Skeleton className="h-40 w-full" />;
}

function Section({
  title,
  description,
  children,
  actions,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <CardTitle>{title}</CardTitle>
          {description ? <CardDescription>{description}</CardDescription> : null}
        </div>
        {actions}
      </CardHeader>
      <CardContent className="space-y-4">{children}</CardContent>
    </Card>
  );
}

function StatBox({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-lg border bg-card p-4">
      <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold tracking-tight">{value}</p>
      {hint ? <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function StatsTab({ onOpenJobs }: { onOpenJobs: () => void }) {
  const { data, isLoading, error, mutate } = useSWR<StatsData>("/api/admin/stats", fetcher, {
    refreshInterval: 30_000,
  });
  if (isLoading) return <Loading />;
  if (error || !data) return <p className="text-sm text-destructive">Gagal memuat statistik.</p>;
  const maxDaily = Math.max(1, ...data.daily.map((d) => d.count));
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatBox label="Total email" value={formatNumber(data.totalEmails)} />
        <StatBox label="Tidak terklaim" value={formatNumber(data.unclaimedEmails)} hint="Hanya terlihat oleh admin" />
        <StatBox label="Pengguna" value={formatNumber(data.totalUsers)} hint={`${data.totalAddresses} alamat`} />
        <StatBox
          label="Penyimpanan"
          value={formatBytes(data.storageRawBytes + data.storageAttachmentBytes)}
          hint={`Mentah ${formatBytes(data.storageRawBytes)} · lampiran ${formatBytes(data.storageAttachmentBytes)}`}
        />
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <StatBox label="Job menunggu" value={formatNumber(data.pendingJobs)} hint={`${data.processingJobs} sedang diproses`} />
        <StatBox label="Job gagal" value={formatNumber(data.failedJobs)} hint="Perlu ditinjau / diproses ulang" />
        <button
          type="button"
          onClick={onOpenJobs}
          className="flex items-center justify-between rounded-lg border bg-card p-4 text-left transition-colors hover:bg-muted/50"
        >
          <div>
            <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Antrean</p>
            <p className="mt-1 text-sm font-medium">Buka antrean job</p>
          </div>
          <RefreshCw className="size-4 text-muted-foreground" />
        </button>
      </div>

      <Section
        title="Email masuk 14 hari terakhir"
        description="Jumlah email yang diterima per hari (UTC)."
        actions={
          <Button variant="ghost" size="icon-sm" onClick={() => void mutate()} aria-label="Muat ulang">
            <RefreshCw className="size-4" />
          </Button>
        }
      >
        <div className="flex h-44 items-end gap-1.5">
          {data.daily.map((d) => (
            <div key={d.day} className="group flex min-w-0 flex-1 flex-col items-center gap-1">
              <span className="text-[10px] font-medium text-muted-foreground opacity-0 group-hover:opacity-100">
                {d.count}
              </span>
              <div
                className="w-full rounded-t bg-primary/80 transition-colors group-hover:bg-primary"
                style={{ height: `${Math.max(2, (d.count / maxDaily) * 100)}%` }}
                title={`${d.day}: ${d.count} email`}
              />
              <span className="text-[10px] text-muted-foreground">{d.day.slice(8)}</span>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Pengguna dengan penyimpanan terbesar">
        {data.topUsers.length === 0 ? (
          <p className="text-sm text-muted-foreground">Belum ada pengguna.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs uppercase tracking-wider text-muted-foreground">
                  <th className="py-2 pr-3 font-medium">Pengguna</th>
                  <th className="py-2 pr-3 font-medium">Email</th>
                  <th className="py-2 pr-3 font-medium">Terpakai</th>
                  <th className="py-2 font-medium">Kuota</th>
                </tr>
              </thead>
              <tbody>
                {data.topUsers.map((u) => (
                  <tr key={u.id} className="border-b last:border-0">
                    <td className="py-2 pr-3">
                      <p className="font-medium">{u.name}</p>
                      <p className="text-xs text-muted-foreground">{u.email}</p>
                    </td>
                    <td className="py-2 pr-3">{formatNumber(u.emailCount)}</td>
                    <td className="py-2 pr-3">{formatBytes(u.usedBytes)}</td>
                    <td className="py-2">{formatBytes(u.quotaBytes)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </div>
  );
}

function UsersTab() {
  const { data, isLoading, mutate } = useSWR<{ users: AdminUser[]; invitations: Invitation[] }>(
    "/api/admin/users",
    fetcher,
  );
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"user" | "admin">("user");
  const [inviting, setInviting] = useState(false);
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [quotaDraft, setQuotaDraft] = useState<Record<string, string>>({});

  async function invite(e: React.FormEvent) {
    e.preventDefault();
    setInviting(true);
    try {
      const res = await apiFetch<{ url: string }>("/api/admin/users", {
        method: "POST",
        body: JSON.stringify({ email: email.trim(), role }),
      });
      setInviteLink(res.url);
      setEmail("");
      setCopied(false);
      toast.success("Undangan dibuat");
      await mutate();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setInviting(false);
    }
  }

  async function updateUser(id: string, patch: Record<string, unknown>) {
    try {
      await apiFetch(`/api/admin/users/${id}`, { method: "PATCH", body: JSON.stringify(patch) });
      toast.success("Pengguna diperbarui");
      await mutate();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  async function deleteUser(u: AdminUser) {
    if (!confirm(`Hapus pengguna ${u.email}? Semua email dan data miliknya akan dihapus.`)) return;
    try {
      await apiFetch(`/api/admin/users/${u.id}`, { method: "DELETE" });
      toast.success("Pengguna dihapus");
      await mutate();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  async function copyLink() {
    if (!inviteLink) return;
    try {
      await navigator.clipboard.writeText(inviteLink);
      setCopied(true);
      toast.success("Tautan disalin");
    } catch {
      toast.error("Gagal menyalin; salin manual dari kotak.");
    }
  }

  if (isLoading) return <Loading />;
  if (!data) return <p className="text-sm text-destructive">Gagal memuat pengguna.</p>;

  return (
    <div className="space-y-4">
      <Section
        title="Undang pengguna"
        description="Pendaftaran hanya bisa dilakukan lewat tautan undangan. Tautan berlaku 7 hari dan hanya bisa dipakai sekali."
      >
        <form onSubmit={invite} className="flex flex-wrap items-end gap-3">
          <div className="min-w-56 flex-1 space-y-1">
            <Label htmlFor="invite-email" className="text-xs">
              Alamat email
            </Label>
            <Input
              id="invite-email"
              type="email"
              required
              placeholder="nama@domain.id"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="invite-role" className="text-xs">
              Peran
            </Label>
            <select
              id="invite-role"
              value={role}
              onChange={(e) => setRole(e.target.value as "user" | "admin")}
              className="h-9 rounded-lg border bg-background px-2 text-sm"
            >
              <option value="user">Pengguna</option>
              <option value="admin">Administrator</option>
            </select>
          </div>
          <Button type="submit" disabled={inviting}>
            {inviting ? <Loader2 className="animate-spin" /> : <UserPlus className="size-4" />}
            Buat undangan
          </Button>
        </form>
        {inviteLink ? (
          <div className="space-y-2 rounded-lg border border-primary/30 bg-primary/5 p-3">
            <p className="text-xs font-medium">Tautan undangan (tampil sekali — salin dan kirim ke pengguna):</p>
            <div className="flex flex-wrap items-center gap-2">
              <code className="min-w-0 flex-1 break-all rounded bg-background px-2 py-1.5 text-xs">{inviteLink}</code>
              <Button variant="outline" size="sm" onClick={() => void copyLink()}>
                {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
                {copied ? "Tersalin" : "Salin"}
              </Button>
            </div>
          </div>
        ) : null}
      </Section>

      <Section title={`Pengguna (${data.users.length})`}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-xs uppercase tracking-wider text-muted-foreground">
                <th className="py-2 pr-3 font-medium">Nama & email</th>
                <th className="py-2 pr-3 font-medium">Peran</th>
                <th className="py-2 pr-3 font-medium">Alamat</th>
                <th className="py-2 pr-3 font-medium">Penyimpanan</th>
                <th className="py-2 pr-3 font-medium">Kuota (MB)</th>
                <th className="py-2 font-medium">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {data.users.map((u) => (
                <tr key={u.id} className="border-b align-top last:border-0">
                  <td className="py-3 pr-3">
                    <p className="font-medium">{u.name}</p>
                    <p className="text-xs text-muted-foreground">{u.email}</p>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">Bergabung {formatDateTime(u.createdAt)}</p>
                  </td>
                  <td className="py-3 pr-3">
                    <select
                      value={u.role}
                      onChange={(e) => void updateUser(u.id, { role: e.target.value })}
                      className="h-8 rounded-lg border bg-background px-2 text-xs"
                      aria-label={`Peran ${u.email}`}
                    >
                      <option value="user">Pengguna</option>
                      <option value="admin">Admin</option>
                    </select>
                  </td>
                  <td className="max-w-52 py-3 pr-3 text-xs">
                    {u.addressList ? <span className="break-words">{u.addressList}</span> : <span className="text-muted-foreground">—</span>}
                  </td>
                  <td className="py-3 pr-3 text-xs">
                    {formatBytes(u.usedBytes)}
                    <br />
                    <span className="text-muted-foreground">{formatNumber(u.emailCount)} email</span>
                  </td>
                  <td className="py-3 pr-3">
                    <div className="flex items-center gap-1">
                      <Input
                        type="number"
                        min={0}
                        className="h-8 w-24"
                        value={quotaDraft[u.id] ?? String(Math.round(u.storageQuotaBytes / (1024 * 1024)))}
                        onChange={(e) => setQuotaDraft((p) => ({ ...p, [u.id]: e.target.value }))}
                        aria-label={`Kuota ${u.email} dalam MB`}
                      />
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          const mb = Number(quotaDraft[u.id] ?? Math.round(u.storageQuotaBytes / (1024 * 1024)));
                          if (!Number.isFinite(mb) || mb < 0) {
                            toast.error("Kuota tidak valid");
                            return;
                          }
                          void updateUser(u.id, { storageQuotaBytes: Math.round(mb * 1024 * 1024) });
                        }}
                      >
                        Simpan
                      </Button>
                    </div>
                  </td>
                  <td className="py-3">
                    <Button variant="ghost" size="icon-sm" onClick={() => void deleteUser(u)} aria-label={`Hapus ${u.email}`}>
                      <Trash2 className="size-4 text-destructive" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title={`Undangan (${data.invitations.length})`} description="Tautan undangan tidak disimpan dalam bentuk asli; buat ulang bila hilang.">
        {data.invitations.length === 0 ? (
          <p className="text-sm text-muted-foreground">Belum ada undangan.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs uppercase tracking-wider text-muted-foreground">
                  <th className="py-2 pr-3 font-medium">Email</th>
                  <th className="py-2 pr-3 font-medium">Peran</th>
                  <th className="py-2 pr-3 font-medium">Dibuat</th>
                  <th className="py-2 pr-3 font-medium">Kedaluwarsa</th>
                  <th className="py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {data.invitations.map((inv) => (
                  <tr key={inv.id} className="border-b last:border-0">
                    <td className="py-2 pr-3">{inv.email}</td>
                    <td className="py-2 pr-3">{inv.role === "admin" ? "Admin" : "Pengguna"}</td>
                    <td className="py-2 pr-3 text-xs">{formatDateTime(inv.createdAt)}</td>
                    <td className="py-2 pr-3 text-xs">{formatDateTime(inv.expiresAt)}</td>
                    <td className="py-2">
                      {inv.usedAt ? (
                        <Badge variant="secondary">Sudah dipakai</Badge>
                      ) : inv.expired ? (
                        <Badge variant="outline">Kedaluwarsa</Badge>
                      ) : (
                        <Badge>Menunggu</Badge>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </div>
  );
}

function DomainsTab() {
  const { data, isLoading, mutate } = useSWR<{ domains: DomainRow[] }>("/api/admin/domains", fetcher);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  async function addDomain(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch("/api/admin/domains", { method: "POST", body: JSON.stringify({ name: name.trim() }) });
      toast.success("Domain ditambahkan");
      setName("");
      await mutate();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function toggleDomain(d: DomainRow, isActive: boolean) {
    try {
      await apiFetch(`/api/admin/domains/${d.id}`, { method: "PATCH", body: JSON.stringify({ isActive }) });
      await mutate();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  async function deleteDomain(d: DomainRow) {
    if (!confirm(`Hapus domain ${d.name}? Semua alamat di domain ini juga akan terhapus.`)) return;
    try {
      await apiFetch(`/api/admin/domains/${d.id}`, { method: "DELETE" });
      toast.success("Domain dihapus");
      await mutate();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  return (
    <Section title="Domain" description="Domain yang dapat menerima email. Domain nonaktif tidak dapat diklaim dan tidak menerima email baru.">
      <form onSubmit={addDomain} className="flex flex-wrap items-end gap-3">
        <div className="min-w-56 flex-1 space-y-1">
          <Label htmlFor="domain-name" className="text-xs">
            Nama domain
          </Label>
          <Input
            id="domain-name"
            required
            placeholder="contoh.id"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <Button type="submit" disabled={busy}>
          {busy ? <Loader2 className="animate-spin" /> : <Plus className="size-4" />}
          Tambah domain
        </Button>
      </form>

      {isLoading ? (
        <Loading />
      ) : !data?.domains.length ? (
        <p className="text-sm text-muted-foreground">Belum ada domain.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-xs uppercase tracking-wider text-muted-foreground">
                <th className="py-2 pr-3 font-medium">Domain</th>
                <th className="py-2 pr-3 font-medium">Alamat</th>
                <th className="py-2 pr-3 font-medium">Aktif</th>
                <th className="py-2 font-medium">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {data.domains.map((d) => (
                <tr key={d.id} className="border-b last:border-0">
                  <td className="py-2 pr-3 font-medium">{d.name}</td>
                  <td className="py-2 pr-3">{d.addressCount}</td>
                  <td className="py-2 pr-3">
                    <Switch checked={d.isActive} onCheckedChange={(v) => void toggleDomain(d, v)} aria-label={`Aktifkan ${d.name}`} />
                  </td>
                  <td className="py-2">
                    <Button variant="ghost" size="icon-sm" onClick={() => void deleteDomain(d)} aria-label={`Hapus ${d.name}`}>
                      <Trash2 className="size-4 text-destructive" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

function AddressesTab() {
  const { data, isLoading, mutate } = useSWR<{ addresses: AddressRow[] }>("/api/admin/addresses", fetcher);
  const { data: domainsData } = useSWR<{ domains: DomainRow[] }>("/api/admin/domains", fetcher);
  const { data: usersData } = useSWR<{ users: AdminUser[] }>("/api/admin/users", fetcher);
  const [localPart, setLocalPart] = useState("");
  const [domainId, setDomainId] = useState("");
  const [userId, setUserId] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [busy, setBusy] = useState(false);

  const domains = domainsData?.domains ?? [];
  const users = usersData?.users ?? [];
  const effectiveDomainId = domainId || domains[0]?.id || "";

  async function addAddress(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch("/api/admin/addresses", {
        method: "POST",
        body: JSON.stringify({
          domainId: effectiveDomainId,
          localPart: localPart.trim(),
          userId: userId || null,
          displayName: displayName.trim() || null,
        }),
      });
      toast.success("Alamat dibuat");
      setLocalPart("");
      setDisplayName("");
      await mutate();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function assign(a: AddressRow, newUserId: string) {
    try {
      await apiFetch(`/api/admin/addresses/${a.id}`, {
        method: "PATCH",
        body: JSON.stringify({ userId: newUserId || null }),
      });
      toast.success(newUserId ? "Alamat ditetapkan" : "Kepemilikan alamat dilepas");
      await mutate();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  async function remove(a: AddressRow) {
    if (!confirm(`Hapus alamat ${a.address}?`)) return;
    try {
      await apiFetch(`/api/admin/addresses/${a.id}`, { method: "DELETE" });
      toast.success("Alamat dihapus");
      await mutate();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  return (
    <Section title="Alamat email" description="Setiap alamat adalah kotak masuk. Alamat tanpa pemilik menyimpan email sebagai tidak terklaim.">
      <form onSubmit={addAddress} className="grid gap-3 rounded-lg border bg-muted/30 p-4 sm:grid-cols-2 lg:grid-cols-5">
        <div className="space-y-1">
          <Label htmlFor="addr-local" className="text-xs">
            Nama alamat (local part)
          </Label>
          <Input
            id="addr-local"
            required
            placeholder="nama"
            value={localPart}
            onChange={(e) => setLocalPart(e.target.value)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="addr-domain" className="text-xs">
            Domain
          </Label>
          <select
            id="addr-domain"
            required
            value={effectiveDomainId}
            onChange={(e) => setDomainId(e.target.value)}
            className="h-9 w-full rounded-lg border bg-background px-2 text-sm"
          >
            <option value="">Pilih domain…</option>
            {domains.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
                {d.isActive ? "" : " (nonaktif)"}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="addr-user" className="text-xs">
            Pemilik (opsional)
          </Label>
          <select
            id="addr-user"
            value={userId}
            onChange={(e) => setUserId(e.target.value)}
            className="h-9 w-full rounded-lg border bg-background px-2 text-sm"
          >
            <option value="">Tidak ada (tidak terklaim)</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name} ({u.email})
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="addr-display" className="text-xs">
            Nama tampilan
          </Label>
          <Input
            id="addr-display"
            placeholder="Opsional"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
          />
        </div>
        <div className="flex items-end">
          <Button type="submit" disabled={busy || !domainId} className="w-full">
            {busy ? <Loader2 className="animate-spin" /> : <Plus className="size-4" />}
            Tambah alamat
          </Button>
        </div>
      </form>

      {isLoading ? (
        <Loading />
      ) : !data?.addresses.length ? (
        <p className="text-sm text-muted-foreground">Belum ada alamat.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-xs uppercase tracking-wider text-muted-foreground">
                <th className="py-2 pr-3 font-medium">Alamat</th>
                <th className="py-2 pr-3 font-medium">Pemilik</th>
                <th className="py-2 pr-3 font-medium">Email</th>
                <th className="py-2 font-medium">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {data.addresses.map((a) => (
                <tr key={a.id} className="border-b last:border-0">
                  <td className="py-2 pr-3">
                    <p className="font-medium">{a.address}</p>
                    <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      {a.displayName ? <span>{a.displayName}</span> : null}
                      {!a.domainActive ? <Badge variant="destructive">Domain nonaktif</Badge> : null}
                    </div>
                  </td>
                  <td className="py-2 pr-3">
                    <select
                      value={a.userId ?? ""}
                      onChange={(e) => void assign(a, e.target.value)}
                      className="h-8 w-48 rounded-lg border bg-background px-2 text-xs"
                      aria-label={`Pemilik ${a.address}`}
                    >
                      <option value="">Tidak ada (tidak terklaim)</option>
                      {users.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name} ({u.email})
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="py-2 pr-3">{a.emailCount}</td>
                  <td className="py-2">
                    <Button variant="ghost" size="icon-sm" onClick={() => void remove(a)} aria-label={`Hapus ${a.address}`}>
                      <Trash2 className="size-4 text-destructive" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

function ClaimsTab() {
  const [status, setStatus] = useState<"pending" | "approved" | "rejected">("pending");
  const { data, isLoading, mutate } = useSWR<{ claims: ClaimRow[] }>(
    `/api/admin/claims?status=${status}`,
    fetcher,
  );

  async function decide(claim: ClaimRow, decision: "approve" | "reject") {
    try {
      await apiFetch(`/api/admin/claims/${claim.id}`, {
        method: "POST",
        body: JSON.stringify({ decision }),
      });
      toast.success(decision === "approve" ? "Klaim disetujui" : "Klaim ditolak");
      await mutate();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  return (
    <Section
      title="Klaim alamat"
      description="Setujui pengajuan klaim alamat oleh pengguna. Menyetujui klaim akan memindahkan email tidak terklaim di alamat tersebut ke pengguna."
      actions={
        <select
          value={status}
          onChange={(e) => setStatus(e.target.value as "pending" | "approved" | "rejected")}
          className="h-8 rounded-lg border bg-background px-2 text-sm"
          aria-label="Status klaim"
        >
          <option value="pending">Menunggu</option>
          <option value="approved">Disetujui</option>
          <option value="rejected">Ditolak</option>
        </select>
      }
    >
      {isLoading ? (
        <Loading />
      ) : !data?.claims.length ? (
        <p className="text-sm text-muted-foreground">Tidak ada pengajuan klaim.</p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {data.claims.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-3 p-3 text-sm">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{c.address}</p>
                <p className="text-xs text-muted-foreground">
                  Diajukan oleh {c.userName} ({c.userEmail}) · {formatDateTime(c.createdAt)}
                </p>
                {c.note ? <p className="mt-1 text-xs">Catatan: {c.note}</p> : null}
                {c.status === "pending" && c.currentOwnerId ? (
                  <p className="mt-1 text-xs text-amber-600">Alamat sudah dimiliki pengguna lain.</p>
                ) : null}
              </div>
              {c.status === "pending" ? (
                <div className="flex gap-2">
                  <Button size="sm" onClick={() => void decide(c, "approve")}>
                    Setujui
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => void decide(c, "reject")}>
                    Tolak
                  </Button>
                </div>
              ) : (
                <Badge variant={c.status === "approved" ? "default" : "destructive"}>
                  {c.status === "approved" ? "Disetujui" : "Ditolak"}
                </Badge>
              )}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function JobsTab() {
  const { data, isLoading, mutate } = useSWR<{ counts: Record<string, number>; failed: JobRow[] }>(
    "/api/admin/jobs",
    fetcher,
    { refreshInterval: 15_000 },
  );
  const [busy, setBusy] = useState(false);

  async function requeue(ids?: string[]) {
    setBusy(true);
    try {
      const res = await apiFetch<{ requeued: number }>("/api/admin/jobs", {
        method: "POST",
        body: JSON.stringify(ids ? { ids } : {}),
      });
      toast.success(`${res.requeued} job dimasukkan kembali ke antrean`);
      await mutate();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section
      title="Antrean job"
      description="Job pemrosesan email (parse, simpan isi, aturan). Job gagal dapat diproses ulang setelah penyebabnya diperbaiki."
      actions={
        <div className="flex gap-2">
          <Button variant="ghost" size="icon-sm" onClick={() => void mutate()} aria-label="Muat ulang">
            <RefreshCw className="size-4" />
          </Button>
          <Button size="sm" disabled={busy || !data?.failed.length} onClick={() => void requeue()}>
            <RotateCcw className="size-4" />
            Proses ulang semua
          </Button>
        </div>
      }
    >
      {isLoading ? (
        <Loading />
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            {["pending", "processing", "failed", "done"].map((s) => (
              <Badge key={s} variant={s === "failed" ? "destructive" : "secondary"}>
                {s}: {data?.counts[s] ?? 0}
              </Badge>
            ))}
          </div>
          {!data?.failed.length ? (
            <p className="text-sm text-muted-foreground">Tidak ada job gagal.</p>
          ) : (
            <ul className="space-y-2">
              {data.failed.map((j) => (
                <li key={j.id} className="rounded-lg border p-3 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="destructive">{j.type}</Badge>
                    <span className="text-xs text-muted-foreground">
                      {j.attempts}/{j.maxAttempts} percobaan · {formatDateTime(j.updatedAt)}
                    </span>
                    <Button
                      variant="outline"
                      size="sm"
                      className="ml-auto"
                      disabled={busy}
                      onClick={() => void requeue([j.id])}
                    >
                      <RotateCcw className="size-3.5" />
                      Proses ulang
                    </Button>
                  </div>
                  {j.lastError ? (
                    <p className="mt-2 flex items-start gap-1.5 rounded bg-destructive/10 px-2 py-1.5 font-mono text-xs text-destructive">
                      <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                      <span className="break-all">{j.lastError}</span>
                    </p>
                  ) : null}
                  <p className="mt-1.5 break-all font-mono text-[11px] text-muted-foreground">
                    {JSON.stringify(j.payload)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Section>
  );
}

function UnclaimedTab() {
  const { data: firstPage, isLoading, mutate: reload } = useSWR<{
    items: UnclaimedItem[];
    nextCursor: { receivedAt: string; id: string } | null;
  }>("/api/admin/unclaimed", fetcher);
  const [extra, setExtra] = useState<UnclaimedItem[]>([]);
  const [loadedCursor, setLoadedCursor] = useState<{ receivedAt: string; id: string } | null | undefined>(
    undefined,
  );
  const [loadingMore, setLoadingMore] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const items = [...(firstPage?.items ?? []), ...extra];
  const nextCursor = loadedCursor === undefined ? (firstPage?.nextCursor ?? null) : loadedCursor;

  async function loadMore() {
    if (!nextCursor) return;
    setLoadingMore(true);
    try {
      const sp = new URLSearchParams({
        cursorReceivedAt: nextCursor.receivedAt,
        cursorId: nextCursor.id,
      });
      const res = await apiFetch<{ items: UnclaimedItem[]; nextCursor: { receivedAt: string; id: string } | null }>(
        `/api/admin/unclaimed?${sp.toString()}`,
      );
      setExtra((prev) => [...prev, ...res.items]);
      setLoadedCursor(res.nextCursor);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setLoadingMore(false);
    }
  }

  async function refreshAll() {
    setExtra([]);
    setLoadedCursor(undefined);
    setSelected(new Set());
    await reload();
  }

  async function purge(ids: string[]) {
    if (!ids.length) return;
    if (!confirm(`Hapus permanen ${ids.length} email tidak terklaim?`)) return;
    setBusy(true);
    try {
      const res = await apiFetch<{ deleted: number }>("/api/admin/unclaimed", {
        method: "DELETE",
        body: JSON.stringify({ ids }),
      });
      toast.success(`${res.deleted} email dihapus`);
      await refreshAll();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section
      title="Email tidak terklaim"
      description="Email yang dikirim ke alamat tanpa pemilik. Hanya admin yang dapat melihat dan menghapusnya; menyetujui klaim alamat akan memindahkannya ke pengguna."
      actions={
        <div className="flex gap-2">
          <Button variant="ghost" size="icon-sm" onClick={() => void refreshAll()} aria-label="Muat ulang">
            <RefreshCw className="size-4" />
          </Button>
          <Button
            size="sm"
            variant="destructive"
            disabled={busy || selected.size === 0}
            onClick={() => void purge([...selected])}
          >
            <Trash2 className="size-4" />
            Hapus terpilih ({selected.size})
          </Button>
        </div>
      }
    >
      {isLoading && items.length === 0 ? (
        <Loading />
      ) : items.length === 0 ? (
        <p className="text-sm text-muted-foreground">Tidak ada email tidak terklaim.</p>
      ) : (
        <>
          <ul className="divide-y rounded-lg border">
            {items.map((m) => (
              <li key={m.id} className="flex items-start gap-3 p-3 text-sm">
                <Checkbox
                  checked={selected.has(m.id)}
                  onCheckedChange={(v) =>
                    setSelected((prev) => {
                      const next = new Set(prev);
                      if (v === true) next.add(m.id);
                      else next.delete(m.id);
                      return next;
                    })
                  }
                  aria-label={`Pilih ${m.subject}`}
                />
                <div className="min-w-0 flex-1">
                  <p className="font-medium">
                    {m.subject || "(tanpa subjek)"}{" "}
                    <span className="font-normal text-muted-foreground">→ {m.envelopeTo}</span>
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {m.fromName || m.fromAddr} &lt;{m.fromAddr}&gt; · {formatRelativeDate(m.receivedAt)} ·{" "}
                    {formatBytes(m.rawSize)}
                  </p>
                  <p className="line-clamp-1 text-xs text-muted-foreground">{m.snippet}</p>
                </div>
                <Button variant="ghost" size="icon-sm" onClick={() => void purge([m.id])} aria-label="Hapus email">
                  <Trash2 className="size-4 text-destructive" />
                </Button>
              </li>
            ))}
          </ul>
          {nextCursor ? (
            <div className="text-center">
              <Button variant="outline" size="sm" disabled={loadingMore} onClick={() => void loadMore()}>
                {loadingMore ? "Memuat…" : "Muat lebih banyak"}
              </Button>
            </div>
          ) : null}
        </>
      )}
    </Section>
  );
}

function SettingsTab() {
  const { data, isLoading, mutate } = useSWR<{ settings: SettingsData }>("/api/admin/settings", fetcher);
  const [draft, setDraft] = useState<Partial<SettingsData>>({});
  const [busy, setBusy] = useState(false);
  const form: SettingsData | null = data?.settings ? { ...data.settings, ...draft } : null;
  const patch = (p: Partial<SettingsData>) => setDraft((prev) => ({ ...prev, ...p }));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    setBusy(true);
    try {
      await apiFetch<{ settings: SettingsData }>("/api/admin/settings", {
        method: "PATCH",
        body: JSON.stringify({
          trashRetentionDays: Number(form.trashRetentionDays),
          inboxRetentionDays: Number(form.inboxRetentionDays),
          defaultQuotaBytes: Math.round(Number(form.defaultQuotaBytes)),
          retentionIntervalMinutes: Number(form.retentionIntervalMinutes),
        }),
      });
      toast.success("Pengaturan disimpan");
      await mutate();
      setDraft({});
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (isLoading || !form) return <Loading />;

  return (
    <Section title="Retensi & kuota" description="Pengaturan global untuk retensi email dan kuota bawaan pengguna.">
      <form onSubmit={save} className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="set-trash" className="text-xs">
            Retensi Sampah (hari)
          </Label>
          <Input
            id="set-trash"
            type="number"
            min={1}
            max={365}
            value={form.trashRetentionDays}
            onChange={(e) => patch({ trashRetentionDays: Number(e.target.value) })}
          />
          <p className="text-xs text-muted-foreground">Email di Sampah dihapus permanen setelah jumlah hari ini.</p>
        </div>
        <div className="space-y-1">
          <Label htmlFor="set-inbox" className="text-xs">
            Retensi Inbox (hari, 0 = tanpa batas)
          </Label>
          <Input
            id="set-inbox"
            type="number"
            min={0}
            max={3650}
            value={form.inboxRetentionDays}
            onChange={(e) => patch({ inboxRetentionDays: Number(e.target.value) })}
          />
          <p className="text-xs text-muted-foreground">Email non-arsip di Inbox yang lebih tua dari batas ini akan diarsipkan/dihapus oleh worker.</p>
        </div>
        <div className="space-y-1">
          <Label htmlFor="set-quota" className="text-xs">
            Kuota bawaan pengguna baru (MB)
          </Label>
          <Input
            id="set-quota"
            type="number"
            min={1}
            value={Math.round(form.defaultQuotaBytes / (1024 * 1024))}
            onChange={(e) => patch({ defaultQuotaBytes: Number(e.target.value) * 1024 * 1024 })}
          />
          <p className="text-xs text-muted-foreground">{formatBytes(form.defaultQuotaBytes)} per pengguna baru.</p>
        </div>
        <div className="space-y-1">
          <Label htmlFor="set-interval" className="text-xs">
            Interval worker retensi (menit)
          </Label>
          <Input
            id="set-interval"
            type="number"
            min={10}
            max={1440}
            value={form.retentionIntervalMinutes}
            onChange={(e) => patch({ retentionIntervalMinutes: Number(e.target.value) })}
          />
        </div>
        <div className="sm:col-span-2">
          <Button type="submit" disabled={busy}>
            {busy ? <Loader2 className="animate-spin" /> : null}
            Simpan pengaturan
          </Button>
        </div>
      </form>
    </Section>
  );
}

function AuditTab() {
  const { data: firstPage, isLoading, mutate: reload } = useSWR<{
    items: AuditItem[];
    nextCursor: number | null;
  }>("/api/admin/audit?limit=50", fetcher);
  const [extra, setExtra] = useState<AuditItem[]>([]);
  const [loadedCursor, setLoadedCursor] = useState<number | null | undefined>(undefined);
  const [loadingMore, setLoadingMore] = useState(false);

  const items = [...(firstPage?.items ?? []), ...extra];
  const nextCursor = loadedCursor === undefined ? (firstPage?.nextCursor ?? null) : loadedCursor;

  async function loadMore() {
    if (!nextCursor) return;
    setLoadingMore(true);
    try {
      const res = await apiFetch<{ items: AuditItem[]; nextCursor: number | null }>(
        `/api/admin/audit?limit=50&cursor=${nextCursor}`,
      );
      setExtra((prev) => [...prev, ...res.items]);
      setLoadedCursor(res.nextCursor);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setLoadingMore(false);
    }
  }

  async function refreshAll() {
    setExtra([]);
    setLoadedCursor(undefined);
    await reload();
  }

  return (
    <Section
      title="Audit log"
      description="Catatan tindakan administratif dan keamanan. Isi email dan kata sandi tidak pernah dicatat."
      actions={
        <Button variant="ghost" size="icon-sm" onClick={() => void refreshAll()} aria-label="Muat ulang">
          <RefreshCw className="size-4" />
        </Button>
      }
    >
      {isLoading && items.length === 0 ? (
        <Loading />
      ) : items.length === 0 ? (
        <p className="text-sm text-muted-foreground">Belum ada catatan audit.</p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs uppercase tracking-wider text-muted-foreground">
                  <th className="py-2 pr-3 font-medium">Waktu</th>
                  <th className="py-2 pr-3 font-medium">Pelaku</th>
                  <th className="py-2 pr-3 font-medium">Aksi</th>
                  <th className="py-2 pr-3 font-medium">Target</th>
                  <th className="py-2 font-medium">Detail</th>
                </tr>
              </thead>
              <tbody>
                {items.map((a) => (
                  <tr key={a.id} className="border-b align-top last:border-0">
                    <td className="whitespace-nowrap py-2 pr-3 text-xs">{formatDateTime(a.createdAt)}</td>
                    <td className="py-2 pr-3 text-xs">{a.actorEmail ?? "sistem"}</td>
                    <td className="py-2 pr-3 font-mono text-xs">{a.action}</td>
                    <td className="py-2 pr-3 text-xs">
                      {a.targetType ?? "—"}
                      {a.targetId ? <span className="block text-muted-foreground">{a.targetId}</span> : null}
                    </td>
                    <td className="max-w-72 py-2 text-xs">
                      <span className="break-all font-mono text-[11px] text-muted-foreground">
                        {a.meta ? JSON.stringify(a.meta) : "—"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {nextCursor ? (
            <div className="text-center">
              <Button variant="outline" size="sm" disabled={loadingMore} onClick={() => void loadMore()}>
                {loadingMore ? "Memuat…" : "Muat lebih banyak"}
              </Button>
            </div>
          ) : null}
        </>
      )}
    </Section>
  );
}

type AdminTab =
  | "stats"
  | "users"
  | "domains"
  | "addresses"
  | "claims"
  | "jobs"
  | "unclaimed"
  | "settings"
  | "audit";

export function AdminView() {
  const [tab, setTab] = useState<AdminTab>("stats");

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-6xl space-y-4 p-4 md:p-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Panel admin</h1>
          <p className="text-sm text-muted-foreground">
            Kelola domain, pengguna, alamat, klaim, antrean job, dan kebijakan retensi.
          </p>
        </div>
        <Tabs value={tab} onValueChange={(v) => setTab(v as AdminTab)}>
          <TabsList className="flex-wrap">
            <TabsTrigger value="stats">Ringkasan</TabsTrigger>
            <TabsTrigger value="users">Pengguna</TabsTrigger>
            <TabsTrigger value="domains">Domain</TabsTrigger>
            <TabsTrigger value="addresses">Alamat</TabsTrigger>
            <TabsTrigger value="claims">Klaim</TabsTrigger>
            <TabsTrigger value="jobs">Antrean</TabsTrigger>
            <TabsTrigger value="unclaimed">Tidak terklaim</TabsTrigger>
            <TabsTrigger value="settings">Retensi & kuota</TabsTrigger>
            <TabsTrigger value="audit">Audit</TabsTrigger>
          </TabsList>
          <TabsContent value="stats" className="mt-4">
            {tab === "stats" ? <StatsTab onOpenJobs={() => setTab("jobs")} /> : null}
          </TabsContent>
          <TabsContent value="users" className="mt-4">
            {tab === "users" ? <UsersTab /> : null}
          </TabsContent>
          <TabsContent value="domains" className="mt-4">
            {tab === "domains" ? <DomainsTab /> : null}
          </TabsContent>
          <TabsContent value="addresses" className="mt-4">
            {tab === "addresses" ? <AddressesTab /> : null}
          </TabsContent>
          <TabsContent value="claims" className="mt-4">
            {tab === "claims" ? <ClaimsTab /> : null}
          </TabsContent>
          <TabsContent value="jobs" className="mt-4">
            {tab === "jobs" ? <JobsTab /> : null}
          </TabsContent>
          <TabsContent value="unclaimed" className="mt-4">
            {tab === "unclaimed" ? <UnclaimedTab /> : null}
          </TabsContent>
          <TabsContent value="settings" className="mt-4">
            {tab === "settings" ? <SettingsTab /> : null}
          </TabsContent>
          <TabsContent value="audit" className="mt-4">
            {tab === "audit" ? <AuditTab /> : null}
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}
