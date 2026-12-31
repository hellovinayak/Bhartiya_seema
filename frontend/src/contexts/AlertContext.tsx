/**
 * Shared app data: alerts, incidents, officers and the activity log, all from
 * the backend and kept live over its WebSocket. Every signed-in user sees the
 * same incidents and officer positions.
 */
import React, { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityLog, Alert, BorderIncident, BorderZone, Camera, GeoLocation, User } from '../types';
import {
  CAMERAS,
  SECTORS,
  createIncident as apiCreateIncident,
  deleteIncident as apiDeleteIncident,
  fetchActivity,
  fetchIncidents,
  fetchOfficers,
  updateIncident as apiUpdateIncident,
  updateMyLocation,
} from '../services/operationsService';
import { playAlertTone } from '../services/simulationService';
import { useAuth } from './AuthContext';
import {
  BackendAlertRecord,
  FeedStatus,
  LiveEvent,
  subscribeBackendAlerts,
  toAlert,
} from '../services/backendAlerts';
import { apiFetch } from '../lib/backend';

const READ_KEY = 'bs_server_alerts_read';
const CLEARED_KEY = 'bs_server_alerts_cleared_before';

const loadReadIds = (): Set<string> => {
  try {
    return new Set(JSON.parse(localStorage.getItem(READ_KEY) || '[]'));
  } catch {
    return new Set();
  }
};

const saveReadIds = (ids: Set<string>) => {
  try {
    localStorage.setItem(READ_KEY, JSON.stringify([...ids].slice(-1000)));
  } catch {
    /* storage unavailable */
  }
};

const loadClearedBefore = () => {
  try {
    return localStorage.getItem(CLEARED_KEY) || '';
  } catch {
    return '';
  }
};

const byReportedDesc = (a: BorderIncident, b: BorderIncident) =>
  new Date(b.reportedAt).getTime() - new Date(a.reportedAt).getTime();

interface AlertContextType {
  alerts: Alert[];
  incidents: BorderIncident[];
  sectors: BorderZone[];
  cameras: Camera[];
  officers: User[];
  activityLogs: ActivityLog[];
  unreadCount: number;
  /** Sign-ups waiting for approval (admin only, else 0). */
  pendingSignups: number;
  loading: boolean;
  error: string | null;
  soundEnabled: boolean;
  markAsRead: (alertId: string) => void;
  markAllAsRead: () => void;
  getIncidentDetails: (incidentId: string) => BorderIncident | undefined;
  clearAlerts: () => Promise<void>;
  createIncident: (incident: Partial<BorderIncident>) => Promise<BorderIncident>;
  updateIncident: (id: string, updates: Partial<BorderIncident>) => Promise<void>;
  updateUserLocation: (user: User, location: GeoLocation) => Promise<void>;
  deleteIncident: (id: string) => Promise<void>;
  refreshPendingSignups: () => void;
  retry: () => void;
  toggleSound: () => void;
  /** Connection state of the live backend feed. */
  feedStatus: FeedStatus;
}

const AlertContext = createContext<AlertContextType | undefined>(undefined);

export const AlertProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const sessionKey = user ? `${user.role}:${user.id}` : 'anon';
  const isAdmin = user?.role === 'admin';

  const [serverRecords, setServerRecords] = useState<BackendAlertRecord[]>([]);
  const [readIds, setReadIds] = useState<Set<string>>(loadReadIds);
  const [clearedBefore, setClearedBefore] = useState<string>(loadClearedBefore);
  const [feedStatus, setFeedStatus] = useState<FeedStatus>('connecting');
  const [incidents, setIncidents] = useState<BorderIncident[]>([]);
  const [officers, setOfficers] = useState<User[]>([]);
  const [activityLogs, setActivityLogs] = useState<ActivityLog[]>([]);
  const [pendingSignups, setPendingSignups] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const lastAlertId = useRef<string | null>(null);

  const refreshPendingSignups = useCallback(() => {
    if (!isAdmin) {
      setPendingSignups(0);
      return;
    }
    apiFetch('/admin/users')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => data && setPendingSignups(data.users.filter((u: { status: string }) => u.status === 'pending').length))
      .catch(() => undefined);
  }, [isAdmin]);

  /** Load everything shared (called on connect and on retry). */
  const loadShared = useCallback(async () => {
    try {
      const [inc, offs, logs] = await Promise.all([fetchIncidents(), fetchOfficers(), fetchActivity()]);
      setIncidents(inc.sort(byReportedDesc));
      setOfficers(offs);
      setActivityLogs(logs);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load data');
    } finally {
      setLoading(false);
    }
    refreshPendingSignups();
  }, [refreshPendingSignups]);

  const handleEvent = useCallback((event: LiveEvent) => {
    switch (event.type) {
      case 'incident': {
        const incident = event.incident as BorderIncident;
        setIncidents((prev) => [incident, ...prev.filter((i) => i.id !== incident.id)].sort(byReportedDesc));
        break;
      }
      case 'incident_deleted':
        setIncidents((prev) => prev.filter((i) => i.id !== event.id));
        break;
      case 'officer': {
        const officer = event.officer as User;
        setOfficers((prev) => [officer, ...prev.filter((o) => o.id !== officer.id)]);
        break;
      }
      case 'activity':
        setActivityLogs((prev) => [event.log as ActivityLog, ...prev].slice(0, 100));
        break;
      case 'user_pending':
        refreshPendingSignups();
        break;
      default:
        break;
    }
  }, [refreshPendingSignups]);

  // Live feed: alerts + shared data, reconnecting when the user changes
  useEffect(() => {
    if (!user) {
      setIncidents([]);
      setOfficers([]);
      setActivityLogs([]);
      setServerRecords([]);
      setLoading(false);
    } else {
      setLoading(true);
    }
    return subscribeBackendAlerts({
      onSnapshot: (records) => setServerRecords(records),
      onAlert: (record) => setServerRecords((prev) =>
        prev.some((item) => item.id === record.id) ? prev : [record, ...prev].slice(0, 500)),
      onEmailStatus: (id, sent) => setServerRecords((prev) =>
        prev.map((item) => (item.id === id ? { ...item, email_sent: sent } : item))),
      onStatus: setFeedStatus,
      onConnected: loadShared,
      onEvent: handleEvent,
    });
  }, [reloadToken, sessionKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const alerts = useMemo(() => {
    const incidentByAlert = new Map(incidents.filter((i) => i.alertId).map((i) => [i.alertId as string, i.id]));
    return serverRecords
      .filter((record) => !clearedBefore || record.timestamp > clearedBefore)
      .map((record) => {
        const alert = toAlert(record, readIds.has(`srv-${record.id}`));
        return { ...alert, incidentId: incidentByAlert.get(alert.id) };
      })
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  }, [clearedBefore, incidents, readIds, serverRecords]);

  useEffect(() => {
    const newest = alerts[0];
    if (!newest || newest.id === lastAlertId.current) return;
    const first = lastAlertId.current === null;
    lastAlertId.current = newest.id;
    if (!first && soundEnabled && !newest.read) playAlertTone();
  }, [alerts, soundEnabled]);

  const unreadCount = alerts.filter((alert) => !alert.read).length;

  const markRead = (ids: string[]) => {
    setReadIds((prev) => {
      const next = new Set(prev);
      ids.forEach((id) => next.add(id));
      saveReadIds(next);
      return next;
    });
  };

  const clearAlerts = async () => {
    // Alerts stay in the backend's records; they are only hidden in this browser.
    const now = new Date().toISOString();
    setClearedBefore(now);
    try {
      localStorage.setItem(CLEARED_KEY, now);
    } catch {
      /* storage unavailable */
    }
  };

  const upsert = (incident: BorderIncident) =>
    setIncidents((prev) => [incident, ...prev.filter((i) => i.id !== incident.id)].sort(byReportedDesc));

  const value = useMemo<AlertContextType>(() => ({
    alerts,
    incidents,
    sectors: SECTORS,
    cameras: CAMERAS,
    officers,
    activityLogs,
    unreadCount,
    pendingSignups,
    loading,
    error,
    soundEnabled,
    markAsRead: (alertId) => markRead([alertId]),
    markAllAsRead: () => markRead(alerts.map((alert) => alert.id)),
    getIncidentDetails: (id) =>
      incidents.find((incident) => incident.id === id || incident.id === alerts.find((alert) => alert.id === id)?.incidentId),
    clearAlerts,
    createIncident: async (incident) => {
      const created = await apiCreateIncident(incident);
      upsert(created);
      return created;
    },
    updateIncident: async (id, updates) => {
      upsert(await apiUpdateIncident(id, updates));
    },
    updateUserLocation: async (_user, location) => {
      const officer = await updateMyLocation(location);
      if (officer) setOfficers((prev) => [officer, ...prev.filter((o) => o.id !== officer.id)]);
    },
    deleteIncident: async (id) => {
      await apiDeleteIncident(id);
      setIncidents((prev) => prev.filter((i) => i.id !== id));
    },
    refreshPendingSignups,
    retry: () => setReloadToken((token) => token + 1),
    toggleSound: () => setSoundEnabled((enabled) => !enabled),
    feedStatus,
  }), [activityLogs, alerts, error, feedStatus, incidents, loading, officers, pendingSignups, soundEnabled, unreadCount]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <AlertContext.Provider value={value}>
      {children}
    </AlertContext.Provider>
  );
};

export const useAlerts = () => {
  const context = useContext(AlertContext);
  if (context === undefined) {
    throw new Error('useAlerts must be used within an AlertProvider');
  }
  return context;
};
