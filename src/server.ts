import { createServer } from "node:http";
import { app } from "./app";
import { redis } from "./config/redis";
import { env } from "./config/env";
import { logger } from "./common/logger";
import { closeSocketServer, initializeSocket } from "./sockets/socketServer";
import { closeDB, connectDB } from "./db";

export const httpServer = createServer(app);
let isListening = false;
const host = "0.0.0.0";

export async function startServer() {
  try {
    await connectDB();
    if (redis) await redis.connect();
    initializeSocket(httpServer);
    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error) => {
        httpServer.off("error", onError);
        reject(error);
      };
      httpServer.once("error", onError);
      httpServer.listen(env.PORT, host, () => {
        httpServer.off("error", onError);
        isListening = true;
        resolve();
      });
    });
    logger.info({ host, port: env.PORT, apiPrefix: env.API_PREFIX }, "Super Delivery API listening");
  } catch (error) {
    logger.fatal({ err: error }, "Failed to start API server");
    await closeDB();
    if (redis) await redis.quit();
    process.exitCode = 1;
    throw error;
  }
}

export async function stopServer() {
  if (isListening) {
    await closeSocketServer();
    isListening = false;
  } else {
    await closeSocketServer();
  }
  if (redis) await redis.quit();
  await closeDB();
}
