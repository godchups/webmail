/** Helper fetch untuk komponen client: melempar Error dengan pesan dari server. */
export class ApiClientError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
    this.code = code;
  }
}

export async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const res = await fetch(url, {
    ...init,
    headers,
    credentials: "same-origin",
  });
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    const obj = (data ?? {}) as { message?: string; error?: string };
    throw new ApiClientError(
      obj.message ?? obj.error ?? `Permintaan gagal (${res.status})`,
      res.status,
      obj.error,
    );
  }
  return data as T;
}

export function errorMessage(err: unknown, fallback = "Terjadi kesalahan"): string {
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}
