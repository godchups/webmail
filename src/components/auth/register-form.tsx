"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, UserPlus } from "lucide-react";

import { authClient } from "@/lib/auth-client";
import { apiFetch, errorMessage } from "@/lib/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function RegisterForm({ token, email, role }: { token: string; email: string; role: string }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (password.length < 10) {
      setError("Kata sandi minimal 10 karakter.");
      return;
    }
    if (password !== confirm) {
      setError("Konfirmasi kata sandi tidak cocok.");
      return;
    }
    setLoading(true);
    try {
      await apiFetch(`/api/invitations/${encodeURIComponent(token)}`, {
        method: "POST",
        body: JSON.stringify({ name: name.trim(), password }),
      });
      const login = await authClient.signIn.email({ email, password, rememberMe: true });
      if (login.error) {
        router.replace("/login");
        return;
      }
      router.replace("/inbox");
      router.refresh();
    } catch (err) {
      setError(errorMessage(err, "Pendaftaran gagal"));
    } finally {
      setLoading(false);
    }
  }

  return (
    <Card className="w-full max-w-sm">
      <CardHeader>
        <div className="mb-2 flex size-10 items-center justify-center rounded-lg bg-primary text-primary-foreground">
          <UserPlus className="size-5" />
        </div>
        <CardTitle>Buat akun dari undangan</CardTitle>
        <CardDescription>
          Alamat: <span className="font-medium text-foreground">{email}</span>
          {role === "admin" ? " (Administrator)" : ""}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="name">Nama</Label>
            <Input id="name" required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="password">Kata sandi</Label>
            <Input
              id="password"
              type="password"
              autoComplete="new-password"
              required
              minLength={10}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">Minimal 10 karakter.</p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="confirm">Ulangi kata sandi</Label>
            <Input
              id="confirm"
              type="password"
              autoComplete="new-password"
              required
              minLength={10}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
            />
          </div>
          {error ? (
            <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
              {error}
            </p>
          ) : null}
          <Button type="submit" className="w-full" disabled={loading}>
            {loading ? <Loader2 className="animate-spin" /> : null}
            Buat akun
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
