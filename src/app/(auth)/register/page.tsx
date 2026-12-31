import type { Metadata } from "next";
import Link from "next/link";

import { RegisterForm } from "@/components/auth/register-form";
import { validateInvitation } from "@/lib/admin-actions";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export const metadata: Metadata = { title: "Pendaftaran" };

export default async function RegisterPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;
  const invitation = token ? await validateInvitation(token) : null;

  if (!token || !invitation) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Undangan tidak valid</CardTitle>
          <CardDescription>
            Tautan undangan tidak ditemukan, sudah dipakai, atau sudah kedaluwarsa. Minta tautan baru kepada
            administrator.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Link href="/login" className={buttonVariants({ variant: "outline", className: "w-full" })}>
            Kembali ke halaman masuk
          </Link>
        </CardContent>
      </Card>
    );
  }

  return <RegisterForm token={token} email={invitation.email} role={invitation.role} />;
}
