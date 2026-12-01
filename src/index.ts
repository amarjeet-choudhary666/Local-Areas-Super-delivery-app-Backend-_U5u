import { startServer, stopServer } from "./server";
import { logger } from "./common/logger";

void startServer().catch(() => {
  process.exitCode = 1;
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    void stopServer()
      .then(() => process.exit(0))
      .catch((error: unknown) => {
        logger.error({ err: error }, "Failed to stop cleanly");
        process.exit(1);
      });
  });
}