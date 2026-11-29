import { useEffect, useRef } from 'react';

export interface ClassicPresenceOptions {
  enabled: boolean;
  identityKey: string;
  flavor: string;
}

const PING_INTERVAL_MS = 45_000;
const INITIAL_RETRY_MS = 3_000;
const MAX_RETRY_MS = 30_000;
const MAX_UNOPENED_FAILURES = 3;

/**
 * Maintains a lightweight presence WebSocket on the Classic Web UI (`/`) so
 * Super Admin live-connection metrics reflect both surfaces without changing UI.
 */
export function useClassicPresence({
  enabled,
  identityKey,
  flavor,
}: ClassicPresenceOptions): void {
  const socketRef = useRef<WebSocket | null>(null);
  const flavorRef = useRef(flavor);
  flavorRef.current = flavor;

  useEffect(() => {
    if (!enabled || typeof WebSocket === 'undefined') {
      return;
    }

    let cancelled = false;
    let reconnectTimer: number | null = null;
    let pingTimer: number | null = null;
    let retryDelay = INITIAL_RETRY_MS;
    let consecutiveUnopenedFailures = 0;

    const clearTimers = () => {
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (pingTimer !== null) {
        window.clearInterval(pingTimer);
        pingTimer = null;
      }
    };

    const connect = () => {
      if (cancelled) return;
      clearTimers();

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const params = new URLSearchParams();
      if (flavorRef.current) params.set('flavor', flavorRef.current);
      const url = `${proto}//${window.location.host}/api/presence/ws?${params.toString()}`;

      let ws: WebSocket;
      try {
        ws = new WebSocket(url);
      } catch {
        return;
      }
      socketRef.current = ws;
      let opened = false;

      ws.addEventListener('open', () => {
        if (cancelled || socketRef.current !== ws) return;
        opened = true;
        retryDelay = INITIAL_RETRY_MS;
        consecutiveUnopenedFailures = 0;
        if (pingTimer !== null) window.clearInterval(pingTimer);
        pingTimer = window.setInterval(() => {
          if (socketRef.current === ws && ws.readyState === WebSocket.OPEN) {
            try {
              ws.send(JSON.stringify({ type: 'ping' }));
            } catch {
              // Ignore transient send errors
            }
          }
        }, PING_INTERVAL_MS);
      });

      ws.addEventListener('close', () => {
        if (socketRef.current === ws) socketRef.current = null;
        clearTimers();
        if (cancelled) return;
        if (!opened) {
          consecutiveUnopenedFailures += 1;
          if (consecutiveUnopenedFailures >= MAX_UNOPENED_FAILURES) {
            return;
          }
        }
        reconnectTimer = window.setTimeout(connect, retryDelay);
        retryDelay = Math.min(retryDelay * 2, MAX_RETRY_MS);
      });

      ws.addEventListener('error', () => {
        try {
          ws.close();
        } catch {
          // Ignore close errors
        }
      });
    };

    connect();

    return () => {
      cancelled = true;
      clearTimers();
      const ws = socketRef.current;
      socketRef.current = null;
      if (ws) {
        try {
          ws.close(1000, 'Presence cleanup');
        } catch {
          // Ignore close errors
        }
      }
    };
  }, [enabled, identityKey]);

  useEffect(() => {
    const ws = socketRef.current;
    if (!enabled || !ws || ws.readyState !== WebSocket.OPEN) return;
    try {
      ws.send(JSON.stringify({ type: 'presence', flavor }));
    } catch {
      // Ignore send errors
    }
  }, [enabled, flavor]);
}
