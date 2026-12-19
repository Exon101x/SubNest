import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ActivityLogEntry,
  BotSettings,
  BotStatus,
  JobRecord,
  QueueSnapshot,
  SystemDiagnostics,
  WsServerEvent,
} from '../shared/types.ts';
import { api, type AuthStatusResponse } from '../lib/api.ts';

export interface ToastItem {
  id: string;
  tone: 'info' | 'success' | 'error';
  message: string;
}

export function useConsoleStore() {
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [wsConnected, setWsConnected] = useState(false);

  const [jobs, setJobs] = useState<JobRecord[]>([]);
  const [settings, setSettings] = useState<BotSettings | null>(null);
  const [botStatus, setBotStatus] = useState<BotStatus | null>(null);
  const [diagnostics, setDiagnostics] = useState<SystemDiagnostics | null>(null);
  const [logs, setLogs] = useState<ActivityLogEntry[]>([]);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimer = useRef<number | null>(null);

  const pushToast = useCallback((tone: ToastItem['tone'], message: string) => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, tone, message }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const applySnapshot = useCallback((snap: QueueSnapshot) => {
    setJobs(snap.jobs);
    setSettings(snap.settings);
    setBotStatus(snap.botStatus);
    setDiagnostics(snap.diagnostics);
    setLogs(snap.logs);
    setLoading(false);
  }, []);

  const authCheckSeqRef = useRef(0);

  const checkAuth = useCallback(async (token: string | null) => {
    const seq = ++authCheckSeqRef.current;
    try {
      const status = await api.getAuthStatus(token);
      if (seq !== authCheckSeqRef.current) return;
      setAuthStatus(status);
      if (status.authenticated) {
        const snap = await api.getState(token);
        if (seq !== authCheckSeqRef.current) return;
        applySnapshot(snap);
      } else {
        setLoading(false);
      }
    } catch {
      if (seq === authCheckSeqRef.current) {
        setLoading(false);
      }
    }
  }, [applySnapshot]);

  useEffect(() => {
    void checkAuth(authToken);
  }, [authToken, checkAuth]);

  // Real-time WebSocket subscription with auto-reconnect and idempotent event handling
  useEffect(() => {
    if (!authStatus?.authenticated) {
      return;
    }

    let cancelled = false;

    const connect = () => {
      if (cancelled) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        if (cancelled) return;
        setWsConnected(true);
        if (authStatus.passcodeRequired && authToken) {
          ws.send(JSON.stringify({ type: 'auth', token: authToken }));
        }
      };

      ws.onmessage = (evt) => {
        try {
          const event = JSON.parse(String(evt.data)) as WsServerEvent;
          switch (event.type) {
            case 'state:init':
              applySnapshot(event.payload);
              break;
            case 'job:created':
              setJobs((prev) => {
                if (prev.some((j) => j.id === event.payload.id)) {
                  return prev.map((j) => (j.id === event.payload.id ? event.payload : j));
                }
                return [event.payload, ...prev];
              });
              break;
            case 'job:updated':
              setJobs((prev) => {
                if (!prev.some((j) => j.id === event.payload.id)) {
                  return [event.payload, ...prev];
                }
                return prev.map((j) => (j.id === event.payload.id ? event.payload : j));
              });
              break;
            case 'job:deleted':
              setJobs((prev) => prev.filter((j) => j.id !== event.payload.id));
              break;
            case 'settings:updated':
              setSettings(event.payload);
              break;
            case 'bot:status':
              setBotStatus(event.payload);
              break;
            case 'diagnostics:updated':
              setDiagnostics(event.payload);
              break;
            case 'log:entry':
              setLogs((prev) => {
                if (prev.some((l) => l.id === event.payload.id)) return prev;
                return [event.payload, ...prev].slice(0, 150);
              });
              break;
            case 'logs:cleared':
              setLogs([]);
              break;
          }
        } catch {
          // Ignore malformed frame
        }
      };

      ws.onclose = (evt) => {
        if (cancelled) return;
        setWsConnected(false);
        if (evt.code === 4003 || evt.code === 4001) {
          setAuthToken(null);
          void checkAuth(null);
          return;
        }
        reconnectTimer.current = window.setTimeout(connect, 2500);
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    connect();

    return () => {
      cancelled = true;
      if (reconnectTimer.current !== null) {
        window.clearTimeout(reconnectTimer.current);
      }
      wsRef.current?.close();
    };
  }, [authStatus?.authenticated, authStatus?.passcodeRequired, authToken, applySnapshot, checkAuth]);

  const unlockConsole = useCallback(async (passcode: string) => {
    const res = await api.login(passcode);
    setAuthToken(res.token);
  }, []);

  const lockConsole = useCallback(async () => {
    try {
      await api.logout(authToken);
    } catch {
      // Ignore logout failure
    }
    setAuthToken(null);
    void checkAuth(null);
  }, [authToken, checkAuth]);

  const refreshState = useCallback(async () => {
    if (!authStatus?.authenticated) return;
    try {
      const snap = await api.getState(authToken);
      applySnapshot(snap);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to refresh state');
    }
  }, [authStatus?.authenticated, authToken, applySnapshot, pushToast]);

  return {
    authToken,
    setAuthToken,
    authStatus,
    loading,
    wsConnected,
    jobs,
    settings,
    botStatus,
    diagnostics,
    logs,
    toasts,
    pushToast,
    dismissToast,
    unlockConsole,
    lockConsole,
    refreshState,
    recheckAuth: (tokenOverride?: string | null) =>
      checkAuth(tokenOverride !== undefined ? tokenOverride : authToken),
  };
}
