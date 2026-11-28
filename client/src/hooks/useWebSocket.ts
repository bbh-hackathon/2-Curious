import {
  ServerMessageSchema,
  type ClientMessage,
  type ServerMessage,
  type StageModels,
} from "@curious-minds/shared";
import { useCallback, useEffect, useRef, useState } from "react";

export type ConnectionState = "connecting" | "connected" | "disconnected";

export interface UseWebSocketOptions {
  preferredLanguage: string;
  onMessage?: (message: ServerMessage) => void;
}

export interface UseWebSocketResult {
  connectionState: ConnectionState;
  sessionId: string | null;
  models: StageModels | null;
  lastError: string | null;
  send: (message: ClientMessage) => boolean;
}

function getWebSocketUrl(): string {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}/ws`;
}

export function useWebSocket({
  preferredLanguage,
  onMessage,
}: UseWebSocketOptions): UseWebSocketResult {
  const [connectionState, setConnectionState] =
    useState<ConnectionState>("connecting");
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [models, setModels] = useState<StageModels | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);

  const socketRef = useRef<WebSocket | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const languageRef = useRef<string>(preferredLanguage);
  const onMessageRef = useRef(onMessage);

  languageRef.current = preferredLanguage;
  onMessageRef.current = onMessage;

  useEffect(() => {
    let disposed = false;
    let reconnectAttempt = 0;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = (): void => {
      if (disposed) {
        return;
      }

      setConnectionState("connecting");
      const ws = new WebSocket(getWebSocketUrl());
      socketRef.current = ws;

      ws.addEventListener("open", () => {
        if (disposed) {
          ws.close();
          return;
        }
        reconnectAttempt = 0;
        setConnectionState("connected");
        setLastError(null);

        const initFrame: ClientMessage = {
          type: "session.init",
          sessionId: sessionIdRef.current ?? undefined,
          preferredLanguage: languageRef.current,
        };
        ws.send(JSON.stringify(initFrame));
      });

      ws.addEventListener("message", (event: MessageEvent<unknown>) => {
        if (typeof event.data !== "string") {
          return;
        }
        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(event.data);
        } catch {
          return;
        }

        const result = ServerMessageSchema.safeParse(parsedJson);
        if (!result.success) {
          return;
        }

        const msg = result.data;
        if (msg.type === "session.ready") {
          sessionIdRef.current = msg.sessionId;
          setSessionId(msg.sessionId);
          setModels(msg.models);
        } else if (msg.type === "error") {
          setLastError(msg.message);
        }

        onMessageRef.current?.(msg);
      });

      ws.addEventListener("close", () => {
        if (socketRef.current === ws) {
          socketRef.current = null;
        }
        if (disposed) {
          return;
        }
        setConnectionState("disconnected");
        const delayMs = Math.min(1000 * 2 ** reconnectAttempt, 10_000);
        reconnectAttempt += 1;
        reconnectTimer = setTimeout(connect, delayMs);
      });

      ws.addEventListener("error", () => {
        setLastError("Connection interrupted. Reconnecting...");
      });
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
      }
      if (socketRef.current) {
        socketRef.current.close();
        socketRef.current = null;
      }
    };
  }, []);

  const send = useCallback((message: ClientMessage): boolean => {
    const ws = socketRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    ws.send(JSON.stringify(message));
    return true;
  }, []);

  return {
    connectionState,
    sessionId,
    models,
    lastError,
    send,
  };
}
