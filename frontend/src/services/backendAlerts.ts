/**
 * Live alerts from the Python detection backend.
 *
 * The backend stores every YOLO / manual alert (SQLite, optionally mirrored
 * to Supabase) and broadcasts new ones over its WebSocket. This module loads
 * the recent history over HTTP and then streams updates, reconnecting
 * automatically when the backend restarts.
 */
import { Alert, BorderIncident } from '../types';
import { apiFetch, backendWsUrl, getSessionToken } from '../lib/backend';

export interface BackendAlertRecord {
  id: number;
  title: string;
  description: string;
  priority: string;
  detected_class: string;
  detected_count: number;
  confidence: number;
  frame_url: string | null;
  email_sent: boolean;
  lat: number | null;
  lng: number | null;
  source: string;
  timestamp: string;
}

export type FeedStatus = 'connecting' | 'live' | 'offline';

const SEVERITIES: BorderIncident['severity'][] = ['low', 'medium', 'high', 'critical'];

export const serverAlertId = (id: number) => `srv-${id}`;

export const toAlert = (record: BackendAlertRecord, read: boolean): Alert => ({
  id: serverAlertId(record.id),
  title: record.title,
  message: record.description,
  severity: (SEVERITIES as string[]).includes(record.priority)
    ? (record.priority as BorderIncident['severity'])
    : 'high',
  source: record.source === 'manual' ? 'manual' : 'yolo',
  timestamp: record.timestamp,
  read,
  location: record.lat != null && record.lng != null ? { lat: record.lat, lng: record.lng } : undefined,
  detected_class: record.detected_class,
  detected_count: record.detected_count,
  confidence: record.confidence,
  frameUrl: record.frame_url ?? undefined,
  emailSent: record.email_sent,
});

/** Other live events on the same socket (incidents, officers, activity…). */
export interface LiveEvent {
  type: string;
  [key: string]: unknown;
}

interface Handlers {
  onSnapshot: (records: BackendAlertRecord[]) => void;
  /** Called after each (re)connect so other data can be refreshed. */
  onConnected?: () => void;
  onEvent?: (event: LiveEvent) => void;
  onAlert: (record: BackendAlertRecord) => void;
  onEmailStatus: (id: number, sent: boolean) => void;
  onStatus: (status: FeedStatus) => void;
}

/** Subscribe to backend alerts. Returns an unsubscribe function. */
export const subscribeBackendAlerts = (handlers: Handlers, limit = 200) => {
  let ws: WebSocket | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let stopped = false;

  const loadHistory = async () => {
    try {
      const response = await apiFetch(`/alerts?limit=${limit}`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      if (!stopped) handlers.onSnapshot(data.alerts || []);
    } catch {
      // Backend not reachable; the WebSocket retry loop will try again.
    }
  };

  const connect = () => {
    if (stopped) return;
    if (!getSessionToken()) {
      // Not signed in yet: check again shortly (the provider wraps the login page too)
      handlers.onStatus('offline');
      scheduleRetry();
      return;
    }
    handlers.onStatus('connecting');
    try {
      ws = new WebSocket(backendWsUrl());
    } catch {
      scheduleRetry();
      return;
    }

    ws.onopen = () => {
      handlers.onStatus('live');
      loadHistory();
      handlers.onConnected?.();
      heartbeat = setInterval(() => ws?.readyState === WebSocket.OPEN && ws.send('ping'), 25_000);
    };
    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        if (data.type === 'alert' && data.alert) handlers.onAlert(data.alert);
        else if (data.type === 'alert_email') handlers.onEmailStatus(data.id, !!data.email_sent);
        else if (data.type) handlers.onEvent?.(data);
      } catch {
        /* ignore malformed messages */
      }
    };
    ws.onclose = () => {
      if (heartbeat) clearInterval(heartbeat);
      heartbeat = null;
      if (!stopped) {
        handlers.onStatus('offline');
        scheduleRetry();
      }
    };
  };

  const scheduleRetry = () => {
    if (stopped) return;
    retryTimer = setTimeout(connect, 4000);
  };

  connect();

  return () => {
    stopped = true;
    if (retryTimer) clearTimeout(retryTimer);
    if (heartbeat) clearInterval(heartbeat);
    if (ws) {
      ws.onclose = null;
      ws.close();
    }
  };
};
