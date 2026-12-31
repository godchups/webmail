import { auth } from "@/lib/auth";
import { getRequestStore } from "./mock-headers";

export async function signInAs(user: { email: string; password: string }): Promise<string> {
  const res = await auth.api.signInEmail({
    body: { email: user.email, password: user.password },
    asResponse: true,
  });
  if (!res.ok) throw new Error(`Gagal login test: ${res.status}`);
  const setCookie = res.headers.get("set-cookie") ?? "";
  const match = setCookie.match(/better-auth\.session_token=([^;]+)/);
  if (!match) throw new Error("Cookie sesi tidak ditemukan");
  return match[1];
}

export async function withSession<T>(fn: () => Promise<T>, token: string): Promise<T> {
  const store = getRequestStore();
  const previous = store.current;
  store.current = new Headers({ cookie: `better-auth.session_token=${token}` });
  try {
    return await fn();
  } finally {
    store.current = previous;
  }
}
