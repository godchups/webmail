"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import useSWR, { useSWRConfig } from "swr";
import useSWRInfinite from "swr/infinite";
import { toast } from "sonner";
import {
  Archive,
  ChevronDown,
  Filter,
  Inbox as InboxIcon,
  Mail,
  MailOpen,
  Paperclip,
  RefreshCw,
  RotateCcw,
  Search,
  Star,
  Tag,
  Trash2,
  X,
} from "lucide-react";

import { apiFetch, errorMessage } from "@/lib/client";
import { formatRelativeDate } from "@/lib/format";
import type {
  EmailDetail,
  EmailListItem,
  EmailListResponse,
  LabelRow,
  MeData,
  MyAddressesResponse,
} from "@/lib/ui-types";
import { cn } from "@/lib/utils";
import { EmailDetailView } from "@/components/mail/email-detail";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";

const FOLDERS = ["inbox", "starred", "archive", "trash", "all"] as const;
type Folder = (typeof FOLDERS)[number];

const FOLDER_TITLE: Record<Folder, string> = {
  inbox: "Kotak masuk",
  starred: "Berbintang",
  archive: "Arsip",
  trash: "Sampah",
  all: "Semua email",
};

function useFilterState() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const rawFolder = searchParams.get("folder") ?? "inbox";
  const folder: Folder = (FOLDERS as readonly string[]).includes(rawFolder) ? (rawFolder as Folder) : "inbox";
  const get = (k: string) => searchParams.get(k) ?? "";

  const update = useCallback(
    (patch: Record<string, string | null>, keepId = false) => {
      const sp = new URLSearchParams(searchParams.toString());
      for (const [k, v] of Object.entries(patch)) {
        if (v === null || v === "") sp.delete(k);
        else sp.set(k, v);
      }
      if (!keepId) sp.delete("id");
      const qs = sp.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [pathname, router, searchParams],
  );

  return { folder, get, update };
}

export function InboxView() {
  const searchParams = useSearchParams();
  const { folder, get, update } = useFilterState();
  const { mutate: globalMutate } = useSWRConfig();

  const labelId = get("labelId");
  const q = get("q");
  const addressId = get("addressId");
  const fromDate = get("from");
  const toDate = get("to");
  const hasAttachment = get("hasAttachment") === "true";
  const unreadOnly = get("unreadOnly") === "true";
  const threadId = get("threadId");

  const urlId = searchParams.get("id");
  const [selectedId, setSelectedId] = useState<string | null>(urlId);
  const [prevUrlId, setPrevUrlId] = useState<string | null>(urlId);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [searchInput, setSearchInput] = useState(q);
  const [prevQ, setPrevQ] = useState(q);
  const [filterOpen, setFilterOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  // Sinkronkan state dengan URL saat navigasi (pola "adjusting state during render").
  if (urlId !== prevUrlId) {
    setPrevUrlId(urlId);
    setSelectedId(urlId);
  }
  if (q !== prevQ) {
    setPrevQ(q);
    setSearchInput(q);
  }

  // Parameter yang menentukan daftar email (tanpa id/cursor).
  const listParams = useMemo(() => {
    const sp = new URLSearchParams();
    sp.set("folder", folder);
    if (labelId) sp.set("labelId", labelId);
    if (q) sp.set("q", q);
    if (addressId) sp.set("addressId", addressId);
    if (fromDate) sp.set("from", fromDate);
    if (toDate) sp.set("to", toDate);
    if (hasAttachment) sp.set("hasAttachment", "true");
    if (unreadOnly) sp.set("unreadOnly", "true");
    if (threadId) sp.set("threadId", threadId);
    return sp.toString();
  }, [folder, labelId, q, addressId, fromDate, toDate, hasAttachment, unreadOnly, threadId]);

  const { data: me } = useSWR<MeData>("/api/me", (url: string) => apiFetch<MeData>(url));
  const { data: addrData } = useSWR<MyAddressesResponse>(
    "/api/addresses/mine",
    (url: string) => apiFetch<MyAddressesResponse>(url),
  );

  const getKey = (pageIndex: number, previous: EmailListResponse | null) => {
    const sp = new URLSearchParams(listParams);
    sp.set("limit", "30");
    if (pageIndex > 0) {
      if (!previous?.nextCursor) return null;
      sp.set("cursorReceivedAt", previous.nextCursor.receivedAt);
      sp.set("cursorId", previous.nextCursor.id);
    }
    return `/api/emails?${sp.toString()}`;
  };
  const {
    data: pages,
    size,
    setSize,
    mutate,
    isLoading,
    isValidating,
    error,
  } = useSWRInfinite<EmailListResponse>(getKey, (url: string) => apiFetch<EmailListResponse>(url), {
    revalidateFirstPage: true,
    persistSize: false,
  });

  const [prevListParams, setPrevListParams] = useState(listParams);
  if (listParams !== prevListParams) {
    setPrevListParams(listParams);
    setSelectedIds(new Set());
  }

  const items: EmailListItem[] = useMemo(() => pages?.flatMap((p) => p.items) ?? [], [pages]);
  const lastPage = pages?.[pages.length - 1];
  const hasMore = Boolean(lastPage?.nextCursor);
  const labels: LabelRow[] = me?.labels ?? [];
  const activeLabel = labels.find((l) => l.id === labelId);

  const refreshAll = useCallback(async () => {
    await Promise.all([mutate(), globalMutate("/api/me")]);
  }, [mutate, globalMutate]);

  useEffect(() => {
    const onNew = () => {
      void mutate();
    };
    window.addEventListener("webmail:new-email", onNew);
    return () => window.removeEventListener("webmail:new-email", onNew);
  }, [mutate]);

  const selectEmail = useCallback(
    (item: EmailListItem | null) => {
      if (!item) {
        setSelectedId(null);
        const url = new URL(window.location.href);
        url.searchParams.delete("id");
        window.history.replaceState(null, "", url);
        return;
      }
      setSelectedId(item.id);
      const url = new URL(window.location.href);
      url.searchParams.set("id", item.id);
      window.history.replaceState(null, "", url);
      if (!item.seen) {
        void apiFetch("/api/emails/actions", {
          method: "POST",
          body: JSON.stringify({ action: "read", ids: [item.id] }),
        })
          .then(refreshAll)
          .catch(() => undefined);
      }
    },
    [refreshAll],
  );

  async function runAction(action: string, ids: string[], extra: Record<string, unknown> = {}) {
    if (!ids.length) return;
    setBusy(true);
    try {
      const res = await apiFetch<{ affected: number }>("/api/emails/actions", {
        method: "POST",
        body: JSON.stringify({ action, ids, ...extra }),
      });
      toast.success(`${res.affected} email diperbarui`);
      setSelectedIds(new Set());
      await refreshAll();
      if (
        selectedId &&
        ids.includes(selectedId) &&
        ["trash", "archive"].includes(action) &&
        folder !== "all" &&
        folder !== "trash"
      ) {
        selectEmail(null);
      }
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function deleteForever(ids: string[]) {
    if (!ids.length) return;
    if (!confirm(`Hapus ${ids.length} email secara permanen? Tindakan ini tidak dapat dibatalkan.`)) return;
    setBusy(true);
    try {
      const res = await apiFetch<{ deleted: number }>("/api/emails/delete", {
        method: "POST",
        body: JSON.stringify({ ids }),
      });
      toast.success(`${res.deleted} email dihapus permanen`);
      setSelectedIds(new Set());
      if (selectedId && ids.includes(selectedId)) selectEmail(null);
      await refreshAll();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  function toggleSelect(id: string, checked: boolean) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  const allSelected = items.length > 0 && items.every((i) => selectedIds.has(i.id));
  function toggleSelectAll(checked: boolean) {
    setSelectedIds(checked ? new Set(items.map((i) => i.id)) : new Set());
  }

  // Shortcut keyboard ala Gmail.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (document.querySelector('[role="dialog"][data-state="open"]')) return;
      const key = e.key;
      if (key === "/") {
        e.preventDefault();
        searchRef.current?.focus();
        return;
      }
      if (!items.length) return;
      const currentIdx = items.findIndex((i) => i.id === selectedId);
      if (key === "j" || key === "ArrowDown") {
        if (currentIdx === items.length - 1 && hasMore) void setSize(size + 1);
        const next = items[Math.min(items.length - 1, currentIdx + 1)];
        if (next) selectEmail(next);
      } else if (key === "k" || key === "ArrowUp") {
        const prev = items[Math.max(0, currentIdx - 1)];
        if (prev) selectEmail(prev);
      } else if (key === "Enter" && currentIdx === -1 && items[0]) {
        selectEmail(items[0]);
      } else if (selectedId) {
        const item = items.find((i) => i.id === selectedId);
        if (!item) return;
        if (key === "s") void runAction(item.starred ? "unstar" : "star", [item.id]);
        else if (key === "u") void runAction(item.seen ? "unread" : "read", [item.id]);
        else if (key === "e") void runAction(item.archived ? "unarchive" : "archive", [item.id]);
        else if (key === "#" || key === "Delete" || key === "Backspace") {
          if (folder === "trash") void deleteForever([item.id]);
          else void runAction("trash", [item.id]);
        } else if (key === "Escape") selectEmail(null);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, selectedId, folder, hasMore, size, selectEmail]);

  const selectedArray = [...selectedIds];
  const hasActiveFilter = Boolean(addressId || fromDate || toDate || hasAttachment || unreadOnly || labelId || threadId);
  const title = activeLabel ? activeLabel.name : FOLDER_TITLE[folder];

  return (
    <div className="flex h-full min-h-0">
      {/* Panel daftar email */}
      <section
        className={cn(
          "flex w-full min-w-0 shrink-0 flex-col border-r md:w-[400px] lg:w-[440px]",
          selectedId ? "hidden md:flex" : "flex",
        )}
      >
        <div className="space-y-2 border-b p-3">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h1 className="truncate text-lg font-semibold tracking-tight">{title}</h1>
              <p className="text-xs text-muted-foreground">
                {items.length > 0 ? `${items.length} email dimuat` : isLoading ? "Memuat…" : "Tidak ada email"}
              </p>
            </div>
            <div className="flex items-center gap-1">
              <Button
                variant={filterOpen || hasActiveFilter ? "secondary" : "ghost"}
                size="icon-sm"
                onClick={() => setFilterOpen((v) => !v)}
                aria-label="Filter"
                title="Filter"
              >
                <Filter className="size-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => void refreshAll()}
                aria-label="Muat ulang"
                title="Muat ulang"
              >
                <RefreshCw className={cn("size-4", isValidating && "animate-spin")} />
              </Button>
            </div>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              update({ q: searchInput.trim() || null });
            }}
            className="relative"
          >
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              ref={searchRef}
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Cari pengirim, subjek, isi… (/)"
              className="h-9 pr-8 pl-8"
              aria-label="Cari email"
            />
            {searchInput ? (
              <button
                type="button"
                onClick={() => {
                  setSearchInput("");
                  update({ q: null });
                }}
                className="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                aria-label="Hapus pencarian"
              >
                <X className="size-4" />
              </button>
            ) : null}
          </form>

          {q ? (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <span>
                Hasil untuk <span className="font-medium text-foreground">&ldquo;{q}&rdquo;</span>
              </span>
              <button className="underline" onClick={() => update({ q: null })}>
                hapus
              </button>
            </div>
          ) : null}

          {filterOpen ? (
            <div className="space-y-3 rounded-lg border bg-muted/30 p-3">
              <div className="grid gap-2 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="filter-address" className="text-xs">
                    Alamat penerima
                  </Label>
                  <select
                    id="filter-address"
                    value={addressId}
                    onChange={(e) => update({ addressId: e.target.value || null })}
                    className="h-8 w-full rounded-lg border bg-background px-2 text-sm"
                  >
                    <option value="">Semua alamat</option>
                    {addrData?.addresses.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.address}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Label</Label>
                  <select
                    value={labelId}
                    onChange={(e) =>
                      update({ labelId: e.target.value || null, folder: e.target.value ? "all" : folder })
                    }
                    className="h-8 w-full rounded-lg border bg-background px-2 text-sm"
                  >
                    <option value="">Semua label</option>
                    {labels.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="filter-from" className="text-xs">
                    Dari tanggal
                  </Label>
                  <Input
                    id="filter-from"
                    type="date"
                    value={fromDate}
                    onChange={(e) => update({ from: e.target.value || null })}
                    className="h-8"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="filter-to" className="text-xs">
                    Sampai tanggal
                  </Label>
                  <Input
                    id="filter-to"
                    type="date"
                    value={toDate}
                    onChange={(e) => update({ to: e.target.value || null })}
                    className="h-8"
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-4">
                <label className="flex cursor-pointer items-center gap-2 text-sm">
                  <Checkbox
                    checked={hasAttachment}
                    onCheckedChange={(v) => update({ hasAttachment: v === true ? "true" : null })}
                  />
                  Ada lampiran
                </label>
                <label className="flex cursor-pointer items-center gap-2 text-sm">
                  <Checkbox
                    checked={unreadOnly}
                    onCheckedChange={(v) => update({ unreadOnly: v === true ? "true" : null })}
                  />
                  Belum dibaca
                </label>
                {hasActiveFilter ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="ml-auto"
                    onClick={() =>
                      update({
                        addressId: null,
                        labelId: null,
                        from: null,
                        to: null,
                        hasAttachment: null,
                        unreadOnly: null,
                        threadId: null,
                        folder: "inbox",
                      })
                    }
                  >
                    Atur ulang
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}

          {items.length > 0 ? (
            <div className="flex items-center gap-2 pt-1">
              <Checkbox
                checked={allSelected}
                onCheckedChange={(v) => toggleSelectAll(v === true)}
                aria-label="Pilih semua"
              />
              <span className="text-xs text-muted-foreground">Pilih semua</span>
              {selectedIds.size > 0 ? (
                <span className="ml-auto text-xs font-medium text-foreground">{selectedIds.size} dipilih</span>
              ) : null}
            </div>
          ) : null}
        </div>

        {selectedIds.size > 0 ? (
          <div className="flex flex-wrap items-center gap-1 border-b bg-muted/40 px-3 py-2">
            <Button
              variant="ghost"
              size="icon-sm"
              disabled={busy}
              onClick={() => void runAction("read", selectedArray)}
              title="Tandai dibaca"
              aria-label="Tandai dibaca"
            >
              <MailOpen className="size-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              disabled={busy}
              onClick={() => void runAction("unread", selectedArray)}
              title="Tandai belum dibaca"
              aria-label="Tandai belum dibaca"
            >
              <Mail className="size-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              disabled={busy}
              onClick={() => void runAction(folder === "archive" ? "unarchive" : "archive", selectedArray)}
              title={folder === "archive" ? "Keluarkan dari arsip" : "Arsipkan"}
              aria-label="Arsipkan"
            >
              {folder === "archive" ? <RotateCcw className="size-4" /> : <Archive className="size-4" />}
            </Button>
            {labels.length > 0 ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon-sm" disabled={busy} title="Beri label" aria-label="Beri label">
                    <Tag className="size-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  <DropdownMenuLabel>Beri label</DropdownMenuLabel>
                  {labels.map((l) => (
                    <DropdownMenuItem
                      key={l.id}
                      onClick={() => void runAction("label", selectedArray, { labelIds: [l.id] })}
                    >
                      <span className="size-2.5 rounded-full" style={{ backgroundColor: l.color }} />
                      {l.name}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
            {folder === "trash" ? (
              <>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  disabled={busy}
                  onClick={() => void runAction("restore", selectedArray)}
                  title="Kembalikan"
                  aria-label="Kembalikan"
                >
                  <RotateCcw className="size-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  disabled={busy}
                  onClick={() => void deleteForever(selectedArray)}
                  title="Hapus permanen"
                  aria-label="Hapus permanen"
                >
                  <Trash2 className="size-4 text-destructive" />
                </Button>
              </>
            ) : (
              <Button
                variant="ghost"
                size="icon-sm"
                disabled={busy}
                onClick={() => void runAction("trash", selectedArray)}
                title="Pindahkan ke sampah"
                aria-label="Pindahkan ke sampah"
              >
                <Trash2 className="size-4" />
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              className="ml-auto"
              onClick={() => setSelectedIds(new Set())}
            >
              Batal
            </Button>
          </div>
        ) : null}

        <div className="min-h-0 flex-1 overflow-y-auto">
          {error ? (
            <div className="p-6 text-center text-sm text-destructive">
              Gagal memuat email.{" "}
              <button className="underline" onClick={() => void mutate()}>
                Coba lagi
              </button>
            </div>
          ) : isLoading && items.length === 0 ? (
            <div className="space-y-3 p-4">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="space-y-2 rounded-lg border p-3">
                  <Skeleton className="h-4 w-1/3" />
                  <Skeleton className="h-4 w-2/3" />
                  <Skeleton className="h-3 w-full" />
                </div>
              ))}
            </div>
          ) : items.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center text-muted-foreground">
              <InboxIcon className="size-10 opacity-40" />
              <p className="text-sm font-medium text-foreground">Tidak ada email di sini</p>
              <p className="max-w-xs text-xs">
                {q || hasActiveFilter
                  ? "Coba ubah kata kunci atau filter pencarian."
                  : "Email yang masuk ke alamat Anda akan muncul di folder ini."}
              </p>
            </div>
          ) : (
            <ul className="divide-y" role="list">
              {items.map((item) => {
                const active = item.id === selectedId;
                const itemLabels = item.labelIds
                  .map((lid) => labels.find((l) => l.id === lid))
                  .filter((l): l is LabelRow => Boolean(l));
                return (
                  <li key={item.id}>
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => selectEmail(item)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          selectEmail(item);
                        }
                      }}
                      className={cn(
                        "group flex cursor-pointer items-start gap-2.5 px-3 py-2.5 outline-none transition-colors focus-visible:bg-muted hover:bg-muted/60",
                        active && "bg-accent",
                        !item.seen && "bg-primary/[0.03]",
                      )}
                    >
                      <div
                        className="pt-0.5"
                        onClick={(e) => e.stopPropagation()}
                        onKeyDown={(e) => e.stopPropagation()}
                      >
                        <Checkbox
                          checked={selectedIds.has(item.id)}
                          onCheckedChange={(v) => toggleSelect(item.id, v === true)}
                          aria-label={`Pilih email ${item.subject}`}
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <span
                            className={cn(
                              "truncate text-sm",
                              item.seen ? "text-foreground/80" : "font-semibold text-foreground",
                            )}
                          >
                            {item.fromName || item.fromAddr}
                          </span>
                          <span className="shrink-0 text-[11px] text-muted-foreground">
                            {formatRelativeDate(item.receivedAt)}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {!item.seen ? (
                            <span className="size-2 shrink-0 rounded-full bg-primary" aria-label="Belum dibaca" />
                          ) : null}
                          <span
                            className={cn(
                              "truncate text-sm",
                              item.seen ? "text-foreground/70" : "font-medium text-foreground",
                            )}
                          >
                            {item.subject || "(tanpa subjek)"}
                          </span>
                          {item.hasAttachments ? (
                            <Paperclip className="size-3.5 shrink-0 text-muted-foreground" />
                          ) : null}
                        </div>
                        <p className="line-clamp-2 text-xs text-muted-foreground">{item.snippet || " "}</p>
                        {itemLabels.length > 0 || item.archived || item.trashed ? (
                          <div className="mt-1 flex flex-wrap items-center gap-1">
                            {itemLabels.map((l) => (
                              <span
                                key={l.id}
                                className="inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] text-muted-foreground"
                              >
                                <span
                                  className="size-1.5 rounded-full"
                                  style={{ backgroundColor: l.color }}
                                />
                                {l.name}
                              </span>
                            ))}
                            {item.archived && !item.trashed ? (
                              <span className="rounded-full border px-1.5 py-0.5 text-[10px] text-muted-foreground">
                                Arsip
                              </span>
                            ) : null}
                            {item.trashed ? (
                              <span className="rounded-full border px-1.5 py-0.5 text-[10px] text-destructive">
                                Sampah
                              </span>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void runAction(item.starred ? "unstar" : "star", [item.id]);
                        }}
                        className="shrink-0 rounded p-1 text-muted-foreground hover:text-foreground"
                        aria-label={item.starred ? "Hapus bintang" : "Beri bintang"}
                      >
                        <Star
                          className={cn("size-4", item.starred && "fill-amber-400 text-amber-400")}
                        />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {hasMore ? (
            <div className="p-3 text-center">
              <Button
                variant="outline"
                size="sm"
                disabled={isValidating}
                onClick={() => void setSize(size + 1)}
              >
                <ChevronDown className="size-4" />
                {isValidating ? "Memuat…" : "Muat lebih banyak"}
              </Button>
            </div>
          ) : items.length > 0 ? (
            <p className="p-4 text-center text-xs text-muted-foreground">Semua email sudah ditampilkan.</p>
          ) : null}
        </div>
      </section>

      {/* Panel detail email */}
      <section className={cn("min-w-0 flex-1", selectedId ? "flex flex-col" : "hidden md:flex md:flex-col")}>
        {selectedId ? (
          <EmailDetailView
            key={selectedId}
            id={selectedId}
            labels={labels}
            onChanged={refreshAll}
            onClose={() => selectEmail(null)}
          />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center text-muted-foreground">
            <div className="flex size-14 items-center justify-center rounded-2xl bg-muted">
              <Mail className="size-7 opacity-60" />
            </div>
            <div>
              <p className="text-sm font-medium text-foreground">Pilih email untuk dibaca</p>
              <p className="mt-1 max-w-xs text-xs">
                Gunakan tombol <kbd className="rounded border px-1">j</kbd> /{" "}
                <kbd className="rounded border px-1">k</kbd> untuk berpindah,{" "}
                <kbd className="rounded border px-1">/</kbd> untuk mencari.
              </p>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

export type { EmailDetail };
