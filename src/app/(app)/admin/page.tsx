import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { AdminView } from "@/components/admin/admin-view";
import { getSessionUser } from "@/lib/session";

export const metadata: Metadata = { title: "Panel admin" };

export default async function AdminPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (user.role !== "admin") redirect("/inbox");
  return <AdminView />;
}
