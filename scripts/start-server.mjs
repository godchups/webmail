import { spawn } from "node:child_process";

/**
 * Jalankan server Next.js dan worker antrean dalam satu container.
 * Dipakai di hosting single-service (mis. Render free) agar email tidak
 * menggantung di antrean. Matikan worker dengan RUN_WORKER=false.
 */
const children = [spawn("node", ["server.js"], { stdio: "inherit" })];

if (process.env.RUN_WORKER !== "false") {
  children.push(
    spawn("npx", ["tsx", "src/worker/main.ts"], { stdio: "inherit" }),
  );
}

let stopping = false;

function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (!child.killed) child.kill(signal);
  }
  setTimeout(() => process.exit(0), 8_000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

for (const child of children) {
  child.on("exit", (code, signal) => {
    if (stopping) return;
    console.error(
      `Proses anak berhenti (code=${code ?? "null"}, signal=${signal ?? "null"})`,
    );
    shutdown("SIGTERM");
    process.exit(code ?? 1);
  });
}
