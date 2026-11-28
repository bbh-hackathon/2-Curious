import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fastifyStatic from "@fastify/static";
import fastifyWebsocket from "@fastify/websocket";
import {
  ClientMessageSchema,
  MAX_IMAGE_BYTES,
  MAX_WS_PAYLOAD_BYTES,
  type ClientMessage,
  type MetricsResponse,
  type ServerMessage,
} from "@curious-minds/shared";
import Fastify, { type FastifyInstance } from "fastify";
import type { RawData, WebSocket } from "ws";
import { config, getActiveModels } from "./config.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_DIST_DIR = path.resolve(__dirname, "../../client/dist");

interface ConnectionState {
  sessionId: string;
  preferredLanguage: string;
  controllers: Set<AbortController>;
  timers: Set<ReturnType<typeof setTimeout>>;
}

function sendFrame(socket: WebSocket, frame: ServerMessage): void {
  if (socket.readyState === socket.OPEN) {
    socket.send(JSON.stringify(frame));
  }
}

function rawDataToString(data: RawData): string {
  if (typeof data === "string") {
    return data;
  }
  if (Buffer.isBuffer(data)) {
    return data.toString("utf8");
  }
  if (Array.isArray(data)) {
    return Buffer.concat(data).toString("utf8");
  }
  return Buffer.from(data).toString("utf8");
}

function cleanupConnection(state: ConnectionState): void {
  for (const controller of state.controllers) {
    controller.abort();
  }
  state.controllers.clear();

  for (const timer of state.timers) {
    clearTimeout(timer);
  }
  state.timers.clear();
}

function handleClientMessage(
  socket: WebSocket,
  state: ConnectionState,
  message: ClientMessage,
  log: FastifyInstance["log"],
): void {
  switch (message.type) {
    case "session.init": {
      if (message.sessionId) {
        state.sessionId = message.sessionId;
      }
      if (message.preferredLanguage) {
        state.preferredLanguage = message.preferredLanguage;
      }
      sendFrame(socket, {
        type: "session.ready",
        sessionId: state.sessionId,
        models: getActiveModels(),
      });
      return;
    }

    case "image.capture": {
      const decodedBytes = Buffer.byteLength(message.imageBase64, "base64");
      if (decodedBytes > MAX_IMAGE_BYTES) {
        sendFrame(socket, {
          type: "error",
          turnId: message.turnId,
          stage: "vision",
          message: "Image exceeds the 6 MB limit. Try a smaller photo!",
          recoverable: true,
        });
        return;
      }

      sendFrame(socket, {
        type: "stage.status",
        turnId: message.turnId,
        stage: "vision",
        state: "completed",
        latencyMs: 1,
      });
      sendFrame(socket, {
        type: "vision.ready",
        turnId: message.turnId,
        mode: "xray",
        subject: "Photo received (Milestone 1 skeleton)",
        summary:
          "Photo capture is connected! Gemini Vision recognition arrives in Milestone 2.",
      });
      return;
    }

    case "text.query": {
      const language = message.language ?? state.preferredLanguage;
      sendFrame(socket, {
        type: "stage.status",
        turnId: message.turnId,
        stage: "planner",
        state: "completed",
        latencyMs: 1,
      });
      sendFrame(socket, {
        type: "plan.ready",
        turnId: message.turnId,
        mode: "diagram",
        espressoPrompt: message.text,
        language,
        voiceIntro: `Great question! You asked: "${message.text}". The AI illustration pipeline is coming next in Milestone 2!`,
      });
      return;
    }

    case "audio.start": {
      sendFrame(socket, {
        type: "stage.status",
        turnId: message.turnId,
        stage: "asr",
        state: "started",
      });
      return;
    }

    case "audio.chunk": {
      return;
    }

    case "audio.end": {
      sendFrame(socket, {
        type: "stage.status",
        turnId: message.turnId,
        stage: "asr",
        state: "skipped",
      });
      sendFrame(socket, {
        type: "error",
        turnId: message.turnId,
        stage: "asr",
        message:
          "Gradium live voice streaming will be enabled in Milestone 3. Use the text box below in the meantime!",
        recoverable: true,
      });
      return;
    }

    case "part.tap": {
      sendFrame(socket, {
        type: "stage.status",
        turnId: message.turnId,
        stage: "followup",
        state: "completed",
        latencyMs: 1,
      });
      sendFrame(socket, {
        type: "tts.done",
        turnId: message.turnId,
      });
      log.debug(
        { sessionId: state.sessionId, label: message.label },
        "Received part.tap in skeleton mode",
      );
      return;
    }

    case "language.change": {
      state.preferredLanguage = message.language;
      sendFrame(socket, {
        type: "stage.status",
        turnId: message.turnId,
        stage: "language",
        state: "completed",
        latencyMs: 1,
      });
      return;
    }
  }
}

export async function buildServer(): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      level: config.NODE_ENV === "production" ? "info" : "debug",
    },
  });

  // Register @fastify/websocket BEFORE declaring routes
  await app.register(fastifyWebsocket, {
    options: {
      maxPayload: MAX_WS_PAYLOAD_BYTES,
    },
  });

  app.get("/healthz", async () => {
    return {
      status: "ok",
      service: "curious-minds",
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
      models: getActiveModels(),
    };
  });

  app.get("/api/metrics", async (): Promise<MetricsResponse> => {
    return {
      configured: Boolean(config.CLICKHOUSE_URL),
      totalExplorations: 0,
      errorRate: 0,
      modeBreakdown: {},
      stageLatencies: [],
      recentTurns: [],
      models: getActiveModels(),
    };
  });

  app.get("/ws", { websocket: true }, (socket, req) => {
    const state: ConnectionState = {
      sessionId: randomUUID(),
      preferredLanguage: "en",
      controllers: new Set(),
      timers: new Set(),
    };

    app.log.info(
      { sessionId: state.sessionId, remoteAddress: req.ip },
      "WebSocket client connected",
    );

    socket.on("message", (rawData: RawData) => {
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawDataToString(rawData));
      } catch {
        sendFrame(socket, {
          type: "error",
          stage: "protocol",
          message: "Invalid JSON payload.",
          recoverable: true,
        });
        return;
      }

      const validation = ClientMessageSchema.safeParse(parsedJson);
      if (!validation.success) {
        const firstIssue = validation.error.issues[0];
        sendFrame(socket, {
          type: "error",
          stage: "protocol",
          message: firstIssue
            ? `Invalid message (${firstIssue.path.join(".") || "payload"}): ${firstIssue.message}`
            : "Invalid WebSocket message.",
          recoverable: true,
        });
        return;
      }

      try {
        handleClientMessage(socket, state, validation.data, app.log);
      } catch (err) {
        app.log.error(
          { err, sessionId: state.sessionId },
          "Unhandled error processing WebSocket frame",
        );
        sendFrame(socket, {
          type: "error",
          stage: "server",
          message: "Something went wrong handling your request. Please try again!",
          recoverable: true,
        });
      }
    });

    socket.on("close", () => {
      cleanupConnection(state);
      app.log.info({ sessionId: state.sessionId }, "WebSocket client disconnected");
    });

    socket.on("error", (err) => {
      cleanupConnection(state);
      app.log.warn({ err, sessionId: state.sessionId }, "WebSocket connection error");
    });
  });

  // Serve built Vite SPA in production (or whenever client/dist exists)
  if (existsSync(CLIENT_DIST_DIR)) {
    await app.register(fastifyStatic, {
      root: CLIENT_DIST_DIR,
      prefix: "/",
    });

    app.setNotFoundHandler(async (req, reply) => {
      if (
        req.method === "GET" &&
        !req.url.startsWith("/api/") &&
        !req.url.startsWith("/ws") &&
        req.url !== "/healthz"
      ) {
        return reply.sendFile("index.html");
      }
      return reply.code(404).send({ error: "Not Found" });
    });
  }

  return app;
}

async function start(): Promise<void> {
  const app = await buildServer();

  const shutdown = async (signal: string): Promise<void> => {
    app.log.info({ signal }, "Shutting down server");
    await app.close();
    process.exit(0);
  };

  process.once("SIGINT", () => {
    void shutdown("SIGINT");
  });
  process.once("SIGTERM", () => {
    void shutdown("SIGTERM");
  });

  await app.listen({
    host: "0.0.0.0",
    port: config.PORT,
  });
}

start().catch((err: unknown) => {
  console.error("Failed to start Curious Minds server:", err);
  process.exit(1);
});
