import { NextResponse } from "next/server";
import { ZodError } from "zod";

import { AdminError } from "@/lib/admin-actions";
import { EmailAccessError, LabelAccessError } from "@/lib/email-actions";
import { logger } from "@/lib/logger";
import { RuleValidationError } from "@/lib/mail/rules";
import {
  ForbiddenError,
  getSessionUser,
  UnauthorizedError,
  type SessionUser,
} from "@/lib/session";

export interface ApiErrorBody {
  error: string;
  message?: string;
}

export function apiError(status: number, error: string, message?: string) {
  return NextResponse.json<ApiErrorBody>({ error, message }, { status });
}

/** Ubah error yang diketahui menjadi respons; error tak dikenal => 500 tanpa detail. */
export function handleApiError(err: unknown, context: string): Response {
  if (err instanceof UnauthorizedError) return apiError(401, "unauthorized", err.message);
  if (err instanceof ForbiddenError) return apiError(403, "forbidden", err.message);
  if (err instanceof EmailAccessError) return apiError(404, "not_found");
  if (err instanceof LabelAccessError) return apiError(400, "invalid_label", err.message);
  if (err instanceof RuleValidationError) return apiError(400, "invalid_rule", err.message);
  if (err instanceof AdminError) return apiError(err.status, "request_failed", err.message);
  if (err instanceof ZodError) {
    return apiError(400, "invalid_input", err.issues[0]?.message ?? "Input tidak valid");
  }
  logger.error(`api error: ${context}`, { error: err instanceof Error ? err.name : "unknown" });
  return apiError(500, "internal_error");
}

export async function requireApiUser(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) throw new UnauthorizedError();
  return user;
}

export async function requireApiAdmin(): Promise<SessionUser> {
  const user = await requireApiUser();
  if (user.role !== "admin") throw new ForbiddenError();
  return user;
}

export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

export { UnauthorizedError, ForbiddenError };
