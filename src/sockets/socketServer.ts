import type { Server as HttpServer } from "node:http";
import { Server, type Socket } from "socket.io";
import type { Role } from "@prisma/client";
import { prisma } from "../config/database";
import { env } from "../config/env";
import { logger } from "../common/logger";
import { AppError } from "../common/errors/AppError";
import { extractBearerToken } from "../common/utils/auth";
import { verifyAccessToken } from "../common/utils/verifyToken";

type SocketUser = { id: string; role: Role };
type AuthSocket = Socket & { user?: SocketUser };
let io: Server | null = null;

export function initializeSocket(server: HttpServer): Server {
  io = new Server(server, {
    cors: {
      origin: [...env.corsOrigins],
      methods: ["GET", "POST"],
    },
  });

  io.use(async (socket, next) => {
    try {
      const authSocket = socket as AuthSocket;
      const header = socket.handshake.headers.authorization;
      const tokenValue = socket.handshake.auth.token;
      const token = typeof tokenValue === "string"
        ? tokenValue
        : extractBearerToken(header);
      if (!token) throw new AppError(401, "UNAUTHORIZED", "Access token is required");
      const { userId, role } = await verifyAccessToken(token);
      authSocket.user = { id: userId, role };
      next();
    } catch (error) {
      next(error instanceof Error ? error : new Error("Socket authentication failed"));
    }
  });

  io.on("connection", (rawSocket) => {
    const socket = rawSocket as AuthSocket;
    const user = socket.user;
    if (!user) {
      socket.disconnect(true);
      return;
    }
    void socket.join(`user:${user.id}`);
    if (user.role === "ADMIN") void socket.join("admin");
    if (user.role === "RIDER") {
      void prisma.riderProfile.findUnique({ where: { userId: user.id }, select: { id: true } })
        .then((profile) => profile && socket.join(`rider:${profile.id}`))
        .catch((error: unknown) => logger.error({ err: error }, "Failed to join rider room"));
    }

    socket.on("order:join", (orderId: unknown, acknowledge?: (result: { success: boolean; message?: string }) => void) => {
      void joinOrderRoom(socket, orderId).then(
        () => acknowledge?.({ success: true }),
        () => acknowledge?.({ success: false, message: "Not authorized to join this order room" }),
      );
    });
    socket.on("order:leave", (orderId: unknown) => {
      if (typeof orderId === "string") void socket.leave(`order:${orderId}`);
    });
    socket.on("rider:join", (riderProfileId: unknown, acknowledge?: (result: { success: boolean }) => void) => {
      const allowed = user.role === "ADMIN";
      if (typeof riderProfileId === "string" && allowed) {
        void socket.join(`rider:${riderProfileId}`);
        acknowledge?.({ success: true });
      } else {
        acknowledge?.({ success: false });
      }
    });
  });

  return io;
}

async function joinOrderRoom(socket: AuthSocket, orderId: unknown): Promise<void> {
  if (typeof orderId !== "string") throw new Error("Invalid order ID");
  const user = socket.user;
  if (!user) throw new Error("Unauthenticated");
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: {
      customerId: true,
      riderProfile: { select: { userId: true } },
    },
  });
  if (!order) throw new Error("Order not found");
  if (user.role !== "ADMIN" && order.customerId !== user.id && order.riderProfile?.userId !== user.id) {
    throw new Error("Forbidden");
  }
  await socket.join(`order:${orderId}`);
}

export function emitToUser(userId: string, event: string, data: unknown): void {
  io?.to(`user:${userId}`).emit(event, data);
}

export function emitToOrder(orderId: string, event: string, data: unknown): void {
  io?.to(`order:${orderId}`).emit(event, data);
}

export function emitToAdmins(event: string, data: unknown): void {
  io?.to("admin").emit(event, data);
}

export async function closeSocketServer(): Promise<void> {
  if (!io) return;
  const activeServer = io;
  io = null;
  await new Promise<void>((resolve) => activeServer.close(() => resolve()));
}
