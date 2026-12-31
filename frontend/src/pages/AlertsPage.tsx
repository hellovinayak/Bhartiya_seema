import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CheckCheck, FilePlus2, MapPin, X } from 'lucide-react';
import { format } from 'date-fns';
import Header from '../components/layout/Header';
import Footer from '../components/layout/Footer';
import { useAuth } from '../contexts/AuthContext';
import { useAlerts } from '../contexts/AlertContext';
import { frameSrc } from '../lib/backend';
import { Alert, DetectionLabel } from '../types';
import { EmptyState, PageHeader, SeverityBadge, timeAgo } from '../components/ui';

type View = 'unread' | 'all';
const VEHICLES = ['car', 'truck', 'bus', 'motorcycle', 'bicycle'];

const AlertsPage: React.FC = () => {
  const { user } = useAuth();
  const { alerts, markAsRead, markAllAsRead, createIncident, unreadCount } = useAlerts();
  const navigate = useNavigate();

  const [view, setView] = useState<View>(unreadCount > 0 ? 'unread' : 'all');
  const [kind, setKind] = useState<'all' | 'people' | 'vehicles' | 'manual'>('all');
  const [preview, setPreview] = useState<Alert | null>(null);
  const [creating, setCreating] = useState<string | null>(null);

  useEffect(() => {
    if (!preview) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setPreview(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [preview]);

  const list = useMemo(() => {
    return [...alerts]
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .filter((a) => view === 'all' || !a.read)
      .filter((a) => {
        const cls = (a.detected_class ?? '').toLowerCase();
        if (kind === 'people') return cls === 'person';
        if (kind === 'vehicles') return VEHICLES.includes(cls);
        if (kind === 'manual') return a.source === 'manual';
        return true;
      });
  }, [alerts, view, kind]);

  const openIncident = async (alert: Alert) => {
    setCreating(alert.id);
    try {
      const cls = alert.detected_class ?? 'activity';
      const incident = await createIncident({
        title: `${cls.charAt(0).toUpperCase()}${cls.slice(1)} detected${alert.detected_count && alert.detected_count > 1 ? ` (${alert.detected_count})` : ''}`,
        description: alert.message,
        severity: alert.severity,
        status: 'reported',
        source: alert.source === 'manual' ? 'manual' : 'yolo',
        location: alert.location,
        zone: alert.zone,
        aiConfidence: alert.confidence,
        objectType: (cls.charAt(0).toUpperCase() + cls.slice(1)) as DetectionLabel,
        reportedAt: alert.timestamp,
        reportedBy: user?.name ?? 'officer',
        media: alert.frameUrl ? [{ id: `m_${alert.id}`, type: 'image', url: frameSrc(alert.frameUrl), timestamp: alert.timestamp }] : [],
        updates: [],
      });
      markAsRead(alert.id);
      navigate(`/incidents/${incident.id}`);
    } finally {
      setCreating(null);
    }
  };

  const tab = (value: View, label: string, count?: number) => (
    <button
      onClick={() => setView(value)}
      className={`relative h-12 px-1 text-sm ${view === value ? 'font-medium text-ink' : 'text-ink-muted hover:text-ink'}`}
    >
      {label}
      {count !== undefined && <span className="ml-1.5 num text-xs text-ink-faint">{count}</span>}
      {view === value && <span className="absolute inset-x-0 bottom-0 h-0.5 bg-army-green-800" />}
    </button>
  );

  return (
    <div className="min-h-screen flex flex-col">
      <Header />

      <main className="flex-grow px-4 lg:px-6 py-6">
        <div className="mx-auto max-w-[1100px]">
          <PageHeader
            title="Alerts"
            subtitle="Detections from the AI engine and reports filed by officers."
            actions={
              unreadCount > 0 && (
                <button onClick={markAllAsRead} className="btn btn-secondary">
                  <CheckCheck className="h-4 w-4" /> Mark all read
                </button>
              )
            }
          />

          <section className="panel">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4">
              <div className="flex gap-5">
                {tab('unread', 'Unread', unreadCount)}
                {tab('all', 'All', alerts.length)}
              </div>
              <select
                aria-label="Filter by type"
                value={kind}
                onChange={(e) => setKind(e.target.value as typeof kind)}
                className="form-input h-8 w-auto text-sm"
              >
                <option value="all">All types</option>
                <option value="people">People</option>
                <option value="vehicles">Vehicles</option>
                <option value="manual">Officer reports</option>
              </select>
            </div>

            {list.length === 0 ? (
              <EmptyState
                title={view === 'unread' ? 'You’re all caught up' : 'No alerts'}
                hint={view === 'unread' ? 'New detections will show up here.' : undefined}
              />
            ) : (
              <ul className="divide-y divide-line">
                {list.map((alert) => (
                  <li key={alert.id} className={`flex gap-4 px-4 py-4 ${alert.read ? '' : 'bg-army-green-50/40'}`}>
                    {alert.frameUrl ? (
                      <button onClick={() => setPreview(alert)} className="shrink-0" aria-label="View captured frame">
                        <img
                          src={frameSrc(alert.frameUrl)}
                          alt=""
                          loading="lazy"
                          className="h-[72px] w-[112px] rounded object-cover bg-gray-100 hover:opacity-90"
                        />
                      </button>
                    ) : (
                      <div className="flex h-[72px] w-[112px] shrink-0 items-center justify-center rounded border border-dashed border-line text-xs text-ink-faint">
                        {alert.source === 'manual' ? 'Officer report' : 'No image'}
                      </div>
                    )}

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {!alert.read && <span className="h-2 w-2 rounded-full bg-army-green-700" aria-label="Unread" />}
                        <span className="font-medium capitalize text-ink">
                          {alert.detected_class ?? alert.title}
                          {alert.detected_count && alert.detected_count > 1 ? ` × ${alert.detected_count}` : ''}
                        </span>
                        <SeverityBadge severity={alert.severity} />
                        {alert.source === 'manual' && <span className="badge border-line text-ink-muted">Report</span>}
                      </div>
                      <p className="mt-1 text-sm text-ink-muted line-clamp-2">{alert.message}</p>
                      <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-faint">
                        <span title={format(new Date(alert.timestamp), 'PPpp')}>{timeAgo(alert.timestamp)}</span>
                        {alert.confidence != null && <span className="num">{Math.round(alert.confidence)}% confidence</span>}
                        {alert.location && (
                          <span className="inline-flex items-center gap-1 num">
                            <MapPin className="h-3 w-3" />
                            {alert.location.lat.toFixed(4)}, {alert.location.lng.toFixed(4)}
                          </span>
                        )}
                        {alert.emailSent && <span>Email sent</span>}
                      </p>
                    </div>

                    <div className="flex shrink-0 flex-col items-end gap-2">
                      {alert.incidentId ? (
                        <Link to={`/incidents/${alert.incidentId}`} className="btn btn-secondary h-8 text-xs">View incident</Link>
                      ) : (
                        <button
                          onClick={() => openIncident(alert)}
                          disabled={creating === alert.id}
                          className="btn btn-secondary h-8 text-xs"
                        >
                          <FilePlus2 className="h-3.5 w-3.5" /> {creating === alert.id ? 'Creating…' : 'Open incident'}
                        </button>
                      )}
                      {!alert.read && (
                        <button onClick={() => markAsRead(alert.id)} className="text-xs text-ink-muted hover:text-ink">
                          Mark read
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </main>

      {preview?.frameUrl && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-6" role="dialog" aria-modal="true" onClick={() => setPreview(null)}>
          <figure className="max-w-4xl" onClick={(e) => e.stopPropagation()}>
            <img src={frameSrc(preview.frameUrl)} alt={`Captured frame: ${preview.detected_class}`} className="max-h-[80vh] rounded" />
            <figcaption className="mt-2 flex items-center justify-between text-sm text-white/80">
              <span className="capitalize">{preview.detected_class} · {format(new Date(preview.timestamp), 'PPpp')}</span>
              <button onClick={() => setPreview(null)} className="rounded p-1 hover:bg-white/10" aria-label="Close"><X className="h-5 w-5" /></button>
            </figcaption>
          </figure>
        </div>
      )}

      <Footer />
    </div>
  );
};

export default AlertsPage;
