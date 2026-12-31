import React, { createContext, ReactNode, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityLog, Alert, BorderIncident, BorderZone, Camera, User } from '../types';
import {
  addOfficerResponse,
  clearAllAlerts,
  createAlert,
  createIncident,
  deleteIncident,
  markAlertRead,
  onActivityLogs,
  onAlerts,
  onCameras,
  onIncidents,
  onSectors,
  onUsers,
  updateIncident,
  updateUserLocation,
} from '../services/firestoreService';
import { playAlertTone } from '../services/simulationService';
import { useAuth } from './AuthContext';
import {
  BackendAlertRecord,
  FeedStatus,
  subscribeBackendAlerts,
  toAlert,
} from '../services/backendAlerts';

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

interface AlertContextType {
  alerts: Alert[];
  incidents: BorderIncident[];
  sectors: BorderZone[];
  cameras: Camera[];
  officers: User[];
  activityLogs: ActivityLog[];
  unreadCount: number;
  loading: boolean;
  error: string | null;
  soundEnabled: boolean;
  markAsRead: (alertId: string) => void;
  markAllAsRead: () => void;
  getProximityAlerts: (user: User) => Alert[];
  getIncidentDetails: (incidentId: string) => BorderIncident | undefined;
  addAlert: (alert: Omit<Alert, 'id' | 'timestamp' | 'read'>) => Promise<void>;
  clearAlerts: () => Promise<void>;
  updateAlert: (id: string, updates: NonNullable<BorderIncident['updates']>, status: string) => Promise<void>;
  createIncident: (incident: Partial<BorderIncident>) => Promise<BorderIncident>;
  updateIncident: (id: string, updates: Partial<BorderIncident>) => Promise<void>;
  updateUserLocation: typeof updateUserLocation;
  deleteIncident: (id: string) => Promise<void>;
  addOfficerResponse: typeof addOfficerResponse;
  retry: () => void;
  toggleSound: () => void;
  /** Connection state of the live backend alert feed. */
  feedStatus: FeedStatus;
}

const AlertContext = createContext<AlertContextType | undefined>(undefined);

export const AlertProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [localAlerts, setLocalAlerts] = useState<Alert[]>([]);
  const [serverRecords, setServerRecords] = useState<BackendAlertRecord[]>([]);
  const [readIds, setReadIds] = useState<Set<string>>(loadReadIds);
  const [clearedBefore, setClearedBefore] = useState<string>(loadClearedBefore);
  const [feedStatus, setFeedStatus] = useState<FeedStatus>('connecting');
  const [incidents, setIncidents] = useState<BorderIncident[]>([]);
  const [sectors, setSectors] = useState<BorderZone[]>([]);
  const [cameras, setCameras] = useState<Camera[]>([]);
  const [officers, setOfficers] = useState<User[]>([]);
  const [activityLogs, setActivityLogs] = useState<ActivityLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const lastAlertId = useRef<string | null>(null);
  // Reconnect the live feed when the signed-in user changes
  const { user } = useAuth();
  const sessionKey = user ? `${user.role}:${user.id}` : 'anon';

  const isSurveillanceAlert = (alert: Alert) =>
    alert.source === 'yolo' ||
    alert.source === 'camera' ||
    `${alert.title} ${alert.message}`.toLowerCase().includes('yolo');

  useEffect(() => {
    setLoading(true);
    setError(null);
    const handleError = (err: Error) => {
      setError(err.message);
      setLoading(false);
    };

    const unsubscribers = [
      onAlerts((items) => {
        setLocalAlerts(items.filter(isSurveillanceAlert));
        setLoading(false);
      }, handleError),
      onIncidents(setIncidents, handleError),
      onSectors(setSectors, handleError),
      onCameras(setCameras, handleError),
      onUsers(setOfficers, handleError),
      onActivityLogs(setActivityLogs, handleError),
    ];

    return () => unsubscribers.forEach((unsubscribe) => unsubscribe());
  }, [reloadToken]);

  // Real alerts stored by the detection backend, streamed live.
  useEffect(() => subscribeBackendAlerts({
    onSnapshot: (records) => setServerRecords(records),
    onAlert: (record) => setServerRecords((prev) =>
      prev.some((item) => item.id === record.id) ? prev : [record, ...prev].slice(0, 500)),
    onEmailStatus: (id, sent) => setServerRecords((prev) =>
      prev.map((item) => (item.id === id ? { ...item, email_sent: sent } : item))),
    onStatus: setFeedStatus,
  }), [reloadToken, sessionKey]);

  const alerts = useMemo(() => {
    const server = serverRecords
      .filter((record) => !clearedBefore || record.timestamp > clearedBefore)
      .map((record) => toAlert(record, readIds.has(`srv-${record.id}`)));
    return [...server, ...localAlerts].sort(
      (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime(),
    );
  }, [clearedBefore, localAlerts, readIds, serverRecords]);

  const markServerRead = (ids: string[]) => {
    setReadIds((prev) => {
      const next = new Set(prev);
      ids.forEach((id) => next.add(id));
      saveReadIds(next);
      return next;
    });
  };

  useEffect(() => {
    const newest = alerts[0];
    if (!newest || newest.id === lastAlertId.current) return;
    lastAlertId.current = newest.id;
    if (soundEnabled && !newest.read) playAlertTone();
  }, [alerts, soundEnabled]);

  const unreadCount = alerts.filter((alert) => !alert.read).length;

  const markAsRead = (alertId: string) => {
    if (alertId.startsWith('srv-')) {
      markServerRead([alertId]);
      return;
    }
    markAlertRead(alertId).catch((err) => setError(err.message));
  };

  const markAllAsRead = () => {
    markServerRead(alerts.filter((alert) => alert.id.startsWith('srv-')).map((alert) => alert.id));
    Promise.all(alerts.filter((alert) => !alert.id.startsWith('srv-')).map((alert) => markAlertRead(alert.id)))
      .catch((err) => setError(err.message));
  };

  const clearAlerts = async () => {
    // Server alerts stay in the backend's records; they are only hidden here.
    const now = new Date().toISOString();
    setClearedBefore(now);
    try {
      localStorage.setItem(CLEARED_KEY, now);
    } catch {
      /* storage unavailable */
    }
    await clearAllAlerts();
  };

  // Proximity filtering is not implemented yet: every officer sees every alert.
  const getProximityAlerts: AlertContextType['getProximityAlerts'] = () => alerts;

  const getIncidentDetails = (incidentId: string) =>
    incidents.find((incident) => incident.id === incidentId || incident.id === alerts.find((alert) => alert.id === incidentId)?.incidentId);

  const value = useMemo<AlertContextType>(() => ({
    alerts,
    incidents,
    sectors,
    cameras,
    officers,
    activityLogs,
    unreadCount,
    loading,
    error,
    soundEnabled,
    markAsRead,
    markAllAsRead,
    getProximityAlerts,
    getIncidentDetails,
    addAlert: async (alert) => {
      await createAlert(alert);
    },
    clearAlerts,
    updateAlert: async (id, updates, status) => {
      await updateIncident(id, { updates, status: status as BorderIncident['status'] });
    },
    createIncident,
    updateIncident,
    updateUserLocation,
    deleteIncident,
    addOfficerResponse,
    retry: () => setReloadToken((token) => token + 1),
    toggleSound: () => setSoundEnabled((enabled) => !enabled),
    feedStatus,
  }), [activityLogs, alerts, cameras, error, feedStatus, incidents, loading, officers, sectors, soundEnabled, unreadCount]); // eslint-disable-line react-hooks/exhaustive-deps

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
