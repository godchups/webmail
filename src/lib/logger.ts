type Level = "debug" | "info" | "warn" | "error";

const enabled = {
  debug: process.env.LOG_LEVEL === "debug",
  info: true,
  warn: true,
  error: true,
};

/**
 * Logger terstruktur minimal. Kebijakan: JANGAN pernah menulis isi email, header
 * sensitif, token, atau secret ke log. Hanya metadata operasional.
 */
function emit(level: Level, msg: string, meta?: Record<string, unknown>) {
  if (!enabled[level]) return;
  const line = JSON.stringify({
    t: new Date().toISOString(),
    level,
    msg,
    ...meta,
  });
  if (level === "error" || level === "warn") console.error(line);
  else console.log(line);
}

export const logger = {
  debug: (msg: string, meta?: Record<string, unknown>) => emit("debug", msg, meta),
  info: (msg: string, meta?: Record<string, unknown>) => emit("info", msg, meta),
  warn: (msg: string, meta?: Record<string, unknown>) => emit("warn", msg, meta),
  error: (msg: string, meta?: Record<string, unknown>) => emit("error", msg, meta),
};

/** Klasifikasi error aman untuk disimpan di kolom last_error (tanpa stack). */
export function safeErrorSummary(err: unknown): string {
  if (err instanceof Error) {
    const code = (err as NodeJS.ErrnoException).code;
    return `${err.name}: ${code ? `[${code}] ` : ""}${err.message}`.slice(0, 1000);
  }
  return String(err).slice(0, 1000);
}
