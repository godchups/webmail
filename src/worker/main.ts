import "dotenv/config";

import { runWorkerOnce, startWorker, stopWorker } from "@/worker";

/**
 * Entry point proses worker: `npm run worker` (lihat Dockerfile/compose).
 * Proses terpisah dari Next.js agar parsing MIME berat tidak membebani app.
 */
process.on("SIGINT", () => {
  stopWorker();
  setTimeout(() => process.exit(0), 10_000).unref();
});
process.on("SIGTERM", () => {
  stopWorker();
  setTimeout(() => process.exit(0), 10_000).unref();
});

if (process.argv.includes("--once")) {
  runWorkerOnce()
    .then((processed) => {
      console.log(`worker --once selesai: ${processed} job diproses`);
      process.exit(0);
    })
    .catch((err) => {
      console.error("worker fatal", err instanceof Error ? err.name : "unknown");
      process.exit(1);
    });
} else {
  startWorker().catch((err) => {
    console.error("worker fatal", err instanceof Error ? err.name : "unknown");
    process.exit(1);
  });
}
