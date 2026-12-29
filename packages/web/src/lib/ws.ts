import { useEffect, useRef, useState } from "react";
import type { WsClientMessage, WsEvent } from "@open-board/core";

export type SocketStatus = "connecting" | "open" | "closed";

export function useStudioSocket(
  roomKey: string | null,
  onEvent: (event: WsEvent) => void,
): SocketStatus {
  const [status, setStatus] = useState<SocketStatus>("connecting");
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  useEffect(() => {
    if (!roomKey) return;

    let closedByCleanup = false;
    let retryCount = 0;
    let reconnectTimer: number | null = null;
    let pingTimer: number | null = null;
    let socket: WebSocket | null = null;

    const sendMsg = (msg: WsClientMessage) => {
      if (socket && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify(msg));
      }
    };

    const connect = () => {
      if (closedByCleanup) return;
      setStatus("connecting");
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const wsUrl = `${protocol}//${window.location.host}/ws`;
      socket = new WebSocket(wsUrl);

      socket.onopen = () => {
        retryCount = 0;
        setStatus("open");
        sendMsg({ type: "subscribe", roomKey });
        pingTimer = window.setInterval(() => {
          sendMsg({ type: "ping" });
        }, 25000);
      };

      socket.onmessage = (evt) => {
        try {
          const parsed = JSON.parse(String(evt.data)) as WsEvent;
          onEventRef.current(parsed);
        } catch {
          // ignore malformed messages
        }
      };

      socket.onclose = () => {
        if (pingTimer !== null) {
          window.clearInterval(pingTimer);
          pingTimer = null;
        }
        setStatus("closed");
        if (!closedByCleanup) {
          const delay = Math.min(8000, 1000 * Math.pow(1.6, retryCount));
          retryCount += 1;
          reconnectTimer = window.setTimeout(connect, delay);
        }
      };

      socket.onerror = () => {
        socket?.close();
      };
    };

    connect();

    return () => {
      closedByCleanup = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (pingTimer !== null) window.clearInterval(pingTimer);
      if (socket) {
        if (socket.readyState === WebSocket.OPEN) {
          sendMsg({ type: "unsubscribe", roomKey });
        }
        socket.close();
      }
    };
  }, [roomKey]);

  return status;
}
