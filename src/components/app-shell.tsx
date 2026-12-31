"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import useSWR from "swr";
import { toast } from "sonner";
import {
  Archive,
  Bell,
  BellOff,
  Inbox as InboxIcon,
  LogOut,
  Mail,
  Menu,
  Moon,
  Settings,
  Shield,
  Star,
  Sun,
  Trash2,
  Monitor,
} from "lucide-react";
import { useTheme } from "next-themes";

import { authClient } from "@/lib/auth-client";
import { apiFetch } from "@/lib/client";
import type { MeData, NewEmailEvent } from "@/lib/ui-types";
import { formatBytes } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Progress } from "@/components/ui/progress";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";

interface ShellUser {
  id: string;
  name: string;
  email: string;
  role: "admin" | "user";
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
}

function NavItem({
  href,
  icon,
  label,
  count,
  active,
  color,
}: {
  href: string;
  icon?: React.ReactNode;
  label: string;
  count?: number;
  active?: boolean;
  color?: string;
}) {
  return (
    <Link
      href={href}
      className={cn(
        "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
        active
          ? "bg-sidebar-accent text-sidebar-accent-foreground"
          : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground",
      )}
    >
      {icon ?? (color ? <span className="size-2.5 rounded-full" style={{ backgroundColor: color }} /> : null)}
      <span className="flex-1 truncate">{label}</span>
      {typeof count === "number" && count > 0 ? (
        <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">{count}</span>
      ) : null}
    </Link>
  );
}

function SidebarContent({
  user,
  me,
  onNavigate,
}: {
  user: ShellUser;
  me: MeData | undefined;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const params = useSearchParams();
  const folder = params.get("folder") ?? "inbox";
  const activeLabel = params.get("labelId");
  const onInbox = pathname === "/inbox";
  const counts = me?.counts;

  return (
    <div className="flex h-full flex-col" onClick={onNavigate}>
      <div className="flex items-center gap-2 px-4 py-4">
        <div className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
          <Mail className="size-4" />
        </div>
        <span className="text-lg font-semibold tracking-tight">Webmail</span>
      </div>

      <ScrollArea className="flex-1 px-3">
        <nav className="space-y-1 pb-4">
          <NavItem
            href="/inbox?folder=inbox"
            icon={<InboxIcon className="size-4" />}
            label="Kotak masuk"
            count={counts?.inbox}
            active={onInbox && folder === "inbox" && !activeLabel}
          />
          <NavItem
            href="/inbox?folder=starred"
            icon={<Star className="size-4" />}
            label="Berbintang"
            count={counts?.starred}
            active={onInbox && folder === "starred"}
          />
          <NavItem
            href="/inbox?folder=archive"
            icon={<Archive className="size-4" />}
            label="Arsip"
            count={counts?.archive}
            active={onInbox && folder === "archive"}
          />
          <NavItem
            href="/inbox?folder=trash"
            icon={<Trash2 className="size-4" />}
            label="Sampah"
            count={counts?.trash}
            active={onInbox && folder === "trash"}
          />

          <div className="pt-4 pb-1">
            <p className="px-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Label</p>
          </div>
          {me?.labels.length ? (
            me.labels.map((l) => (
              <NavItem
                key={l.id}
                href={`/inbox?folder=all&labelId=${l.id}`}
                color={l.color}
                label={l.name}
                count={counts?.labels[l.id]}
                active={onInbox && activeLabel === l.id}
              />
            ))
          ) : (
            <p className="px-3 py-1 text-xs text-muted-foreground">Belum ada label.</p>
          )}

          <div className="pt-4 pb-1">
            <p className="px-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Akun</p>
          </div>
          <NavItem
            href="/settings"
            icon={<Settings className="size-4" />}
            label="Pengaturan & aturan"
            active={pathname === "/settings"}
          />
          {user.role === "admin" ? (
            <NavItem
              href="/admin"
              icon={<Shield className="size-4" />}
              label="Panel admin"
              active={pathname.startsWith("/admin")}
            />
          ) : null}
        </nav>
      </ScrollArea>

      <div className="space-y-3 border-t p-4">
        {me ? (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>Penyimpanan</span>
              <span>
                {formatBytes(me.storage.usedBytes)} / {formatBytes(me.storage.quotaBytes)}
              </span>
            </div>
            <Progress
              value={
                me.storage.quotaBytes > 0
                  ? Math.min(100, (me.storage.usedBytes / me.storage.quotaBytes) * 100)
                  : 0
              }
              className="h-1.5"
            />
          </div>
        ) : null}
        <UserMenu user={user} />
      </div>
    </div>
  );
}

function UserMenu({ user }: { user: ShellUser }) {
  const router = useRouter();
  const { theme, setTheme } = useTheme();
  const [notifPermission, setNotifPermission] = useState<NotificationPermission | "unknown">(() =>
    typeof Notification !== "undefined" ? Notification.permission : "unknown",
  );

  async function signOut() {
    await authClient.signOut();
    router.replace("/login");
    router.refresh();
  }

  async function enableNotifications() {
    if (typeof Notification === "undefined") return;
    const p = await Notification.requestPermission();
    setNotifPermission(p);
    if (p === "granted") toast.success("Notifikasi browser diaktifkan");
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className="flex w-full items-center gap-3 rounded-lg p-2 text-left hover:bg-sidebar-accent/60">
          <Avatar className="size-8">
            <AvatarFallback className="text-xs">{initials(user.name)}</AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{user.name}</p>
            <p className="truncate text-xs text-muted-foreground">{user.email}</p>
          </div>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-60">
        <DropdownMenuLabel>Tampilan & notifikasi</DropdownMenuLabel>
        <DropdownMenuItem onClick={() => setTheme("light")}>
          <Sun /> Terang {theme === "light" ? "✓" : ""}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => setTheme("dark")}>
          <Moon /> Gelap {theme === "dark" ? "✓" : ""}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => setTheme("system")}>
          <Monitor /> Ikuti sistem {theme === "system" ? "✓" : ""}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {notifPermission === "granted" ? (
          <DropdownMenuItem disabled>
            <Bell /> Notifikasi browser aktif
          </DropdownMenuItem>
        ) : notifPermission === "denied" ? (
          <DropdownMenuItem disabled>
            <BellOff /> Notifikasi diblokir browser
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem onClick={enableNotifications}>
            <Bell /> Aktifkan notifikasi browser
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={signOut} variant="destructive">
          <LogOut /> Keluar
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function AppShell({ user, children }: { user: ShellUser; children: React.ReactNode }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const router = useRouter();

  const { data: me, mutate } = useSWR<MeData>(
    "/api/me",
    (url: string) => apiFetch<MeData>(url),
    {
      refreshInterval: 60_000,
      onError: (err) => {
        if ((err as { status?: number }).status === 401) {
          router.replace("/login");
        }
      },
    },
  );

  const handleNewEmail = useCallback((ev: Event) => {
    const detail = (ev as CustomEvent<NewEmailEvent>).detail;
    if (!detail) return;
    toast.info(`Email baru dari ${detail.fromName || detail.fromAddr}`, {
      description: detail.subject || "(tanpa subjek)",
    });
    if (typeof Notification !== "undefined" && Notification.permission === "granted" && document.hidden) {
      try {
        const n = new Notification(`Email baru dari ${detail.fromName || detail.fromAddr}`, {
          body: `${detail.subject || "(tanpa subjek)"}\n${detail.snippet ?? ""}`.slice(0, 240),
          tag: `email-${detail.emailId}`,
        });
        n.onclick = () => {
          window.focus();
          router.push(`/inbox?folder=all&id=${detail.emailId}`);
          n.close();
        };
      } catch {
        // abaikan
      }
    }
  }, [router]);

  useEffect(() => {
    window.addEventListener("webmail:new-email", handleNewEmail);
    return () => window.removeEventListener("webmail:new-email", handleNewEmail);
  }, [handleNewEmail]);

  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    const es = new EventSource("/api/emails/events");
    const onNew = (e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data) as NewEmailEvent;
        window.dispatchEvent(new CustomEvent<NewEmailEvent>("webmail:new-email", { detail: data }));
        void mutate();
      } catch {
        // abaikan payload rusak
      }
    };
    es.addEventListener("new-email", onNew as EventListener);
    return () => {
      es.removeEventListener("new-email", onNew as EventListener);
      es.close();
    };
  }, [mutate]);

  return (
    <div className="flex h-svh w-full overflow-hidden bg-background">
      <aside className="hidden w-72 shrink-0 border-r bg-sidebar md:block">
        <Suspense fallback={null}>
          <SidebarContent user={user} me={me} />
        </Suspense>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-2 border-b px-3 py-2 md:hidden">
          <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" aria-label="Buka menu">
                <Menu className="size-5" />
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="w-72 p-0">
              <SheetTitle className="sr-only">Menu navigasi</SheetTitle>
              <Suspense fallback={null}>
                <SidebarContent user={user} me={me} onNavigate={() => setMobileOpen(false)} />
              </Suspense>
            </SheetContent>
          </Sheet>
          <div className="flex items-center gap-2">
            <div className="flex size-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
              <Mail className="size-3.5" />
            </div>
            <span className="font-semibold">Webmail</span>
          </div>
        </header>
        <main className="min-h-0 flex-1">{children}</main>
      </div>
    </div>
  );
}
