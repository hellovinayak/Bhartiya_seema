import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Eye, Volume2, VolumeX } from 'lucide-react';
import MapView from '../components/map/MapView';
import Header from '../components/layout/Header';
import Footer from '../components/layout/Footer';
import { useAuth } from '../contexts/AuthContext';
import { useAlerts } from '../contexts/AlertContext';
import { apiFetch, backendUrl, frameSrc } from '../lib/backend';
import {
  EmptyState, PageHeader, Panel, SeverityBadge, SeverityDot, StatusBadge, timeAgo,
} from '../components/ui';

interface EngineStats {
  total_people: number;
  total_vehicles: number;
  total_alerts: number;
  start_time: string;
}

interface Health {
  model: string;
  email: string;
}

const greeting = () => {
  const h = new Date().getHours();
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
};

const Kpi: React.FC<{ label: string; value: React.ReactNode; note?: React.ReactNode; tone?: 'alert' }> = ({
  label, value, note, tone,
}) => (
  <div className="px-5 py-4">
    <p className="text-xs text-ink-muted">{label}</p>
    <p className={`mt-1 text-[28px] leading-none font-semibold num ${tone === 'alert' ? 'text-sev-critical' : 'text-ink'}`}>{value}</p>
    {note && <p className="mt-2 text-xs text-ink-faint">{note}</p>}
  </div>
);

const DashboardPage: React.FC = () => {
  const { user } = useAuth();
  const {
    alerts, incidents, activityLogs, unreadCount, error: dataError, retry,
    soundEnabled, toggleSound, feedStatus,
  } = useAlerts();
  const navigate = useNavigate();

  const [health, setHealth] = useState<Health | null>(null);
  const [stats, setStats] = useState<EngineStats | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const h = await fetch(backendUrl('/health'));
        if (!cancelled) setHealth(h.ok ? await h.json() : null);
        const s = await apiFetch('/stats');
        if (!cancelled && s.ok) setStats(await s.json());
      } catch {
        if (!cancelled) setHealth(null);
      }
    };
    load();
    const id = setInterval(load, 5000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, []);

  const openIncidents = useMemo(
    () => incidents.filter((i) => i.status !== 'resolved' && i.status !== 'false-alarm'),
    [incidents],
  );
  const criticalOpen = openIncidents.filter((i) => i.severity === 'critical').length;

  const alertsToday = useMemo(() => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    return alerts.filter((a) => new Date(a.timestamp) >= start);
  }, [alerts]);

  const latest = alerts[0];
  const recentIncidents = useMemo(
    () => [...incidents].sort((a, b) => new Date(b.reportedAt).getTime() - new Date(a.reportedAt).getTime()).slice(0, 6),
    [incidents],
  );

  const firstName = user?.name.split(' ')[0] ?? '';

  return (
    <div className="min-h-screen flex flex-col">
      <Header />

      <main className="flex-grow px-4 py-6 lg:px-6">
        <div className="mx-auto max-w-[1400px]">
          {dataError && (
            <div role="alert" className="alert alert-danger flex items-center justify-between gap-3 text-sm">
              <span>Could not sync data: {dataError}</span>
              <button onClick={retry} className="font-medium underline">Retry</button>
            </div>
          )}

          <PageHeader
            title={`${greeting()}, ${firstName}`}
            subtitle={
              <>
                {openIncidents.length} open incident{openIncidents.length === 1 ? '' : 's'}
                {unreadCount > 0 && <> · {unreadCount} unread alert{unreadCount === 1 ? '' : 's'}</>}
              </>
            }
            actions={
              <>
                <button
                  onClick={toggleSound}
                  className="btn btn-secondary px-2.5"
                  aria-pressed={soundEnabled}
                  title={soundEnabled ? 'Mute alert sound' : 'Unmute alert sound'}
                >
                  {soundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
                </button>
                <button onClick={() => navigate('/surveillance')} className="btn btn-primary">
                  <Eye className="h-4 w-4" /> Open surveillance
                </button>
              </>
            }
          />

          {/* KPI strip */}
          <section className="panel grid grid-cols-2 lg:grid-cols-4 [&>*]:border-line max-lg:[&>*:nth-child(odd)]:border-r max-lg:[&>*:nth-child(-n+2)]:border-b lg:[&>*:not(:last-child)]:border-r">
            <Kpi
              label="Open incidents"
              value={openIncidents.length}
              tone={criticalOpen > 0 ? 'alert' : undefined}
              note={criticalOpen > 0 ? `${criticalOpen} critical` : `${incidents.length} total`}
            />
            <Kpi label="Alerts today" value={alertsToday.length} note={`${unreadCount} unread`} />
            <Kpi
              label="Detections this session"
              value={stats ? stats.total_people + stats.total_vehicles : '—'}
              note={stats ? `${stats.total_people} people · ${stats.total_vehicles} vehicles` : 'AI engine offline'}
            />
            <Kpi
              label="Last detection"
              value={<span className="capitalize">{latest?.detected_class ?? '—'}</span>}
              note={latest ? `${latest.confidence != null ? `${Math.round(latest.confidence)}% · ` : ''}${timeAgo(latest.timestamp)}` : 'No alerts yet'}
            />
          </section>

          <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-12">
            {/* Map */}
            <Panel title="Sector map" action={{ label: 'Open full map', to: '/map' }} className="xl:col-span-8">
              <div className="p-3">
                <MapView darkMode={false} showPatrols heightClass="h-[440px]" />
              </div>
            </Panel>

            {/* Recent alerts */}
            <Panel title="Recent alerts" action={{ label: 'View all', to: '/alerts' }} className="xl:col-span-4 flex flex-col">
              {alerts.length ? (
                <ul className="divide-y divide-line overflow-y-auto max-h-[470px]">
                  {alerts.slice(0, 8).map((alert) => (
                    <li key={alert.id} className="flex items-center gap-3 px-4 py-3">
                      {alert.frameUrl ? (
                        <img src={frameSrc(alert.frameUrl)} alt="" className="h-10 w-14 shrink-0 rounded object-cover bg-gray-100" loading="lazy" />
                      ) : (
                        <span className="flex h-10 w-14 shrink-0 items-center justify-center rounded bg-gray-50 text-[10px] text-ink-faint">
                          {alert.source === 'manual' ? 'Report' : 'No image'}
                        </span>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <SeverityDot severity={alert.severity} />
                          <span className={`truncate text-sm capitalize ${alert.read ? 'text-ink-muted' : 'font-medium text-ink'}`}>
                            {alert.detected_class ?? alert.title}
                            {alert.detected_count && alert.detected_count > 1 ? ` ×${alert.detected_count}` : ''}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-ink-faint num">
                          {timeAgo(alert.timestamp)}
                          {alert.confidence != null && ` · ${Math.round(alert.confidence)}%`}
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState title="No alerts yet" hint="Alerts appear here when the camera detects a person or vehicle." />
              )}
            </Panel>

            {/* Incidents table */}
            <Panel title="Incidents" action={{ label: 'All incidents', to: '/incidents' }} className="xl:col-span-8">
              {recentIncidents.length ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-line text-left text-xs text-ink-muted">
                        <th className="px-4 py-2.5 font-medium">Incident</th>
                        <th className="px-4 py-2.5 font-medium">Severity</th>
                        <th className="px-4 py-2.5 font-medium">Status</th>
                        <th className="px-4 py-2.5 font-medium hidden md:table-cell">Zone</th>
                        <th className="px-4 py-2.5 font-medium text-right">Reported</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {recentIncidents.map((incident) => (
                        <tr
                          key={incident.id}
                          onClick={() => navigate(`/incidents/${incident.id}`)}
                          className="cursor-pointer hover:bg-gray-50"
                        >
                          <td className="px-4 py-3">
                            <Link to={`/incidents/${incident.id}`} className="font-medium text-ink hover:underline" onClick={(e) => e.stopPropagation()}>
                              {incident.title}
                            </Link>
                            <p className="text-xs text-ink-faint truncate max-w-[320px]">{incident.description}</p>
                          </td>
                          <td className="px-4 py-3"><SeverityBadge severity={incident.severity} /></td>
                          <td className="px-4 py-3"><StatusBadge status={incident.status} /></td>
                          <td className="px-4 py-3 text-ink-muted hidden md:table-cell whitespace-nowrap">{incident.zone ?? '—'}</td>
                          <td className="px-4 py-3 text-right text-ink-muted num whitespace-nowrap">{timeAgo(incident.reportedAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <EmptyState title="No incidents" />
              )}
            </Panel>

            {/* System + activity */}
            <div className="xl:col-span-4 space-y-6">
              <Panel title="System">
                <dl className="divide-y divide-line text-sm">
                  {([
                    ['AI engine', health ? (health.model === 'loaded' ? 'Online' : 'Model not loaded') : 'Offline', !!health && health.model === 'loaded'],
                    ['Live alert feed', feedStatus === 'live' ? 'Connected' : feedStatus === 'connecting' ? 'Connecting' : 'Disconnected', feedStatus === 'live'],
                    ['Email alerts', health ? (health.email === 'configured' ? 'On' : 'Off') : '—', health?.email === 'configured'],
                  ] as const).map(([label, value, ok]) => (
                    <div key={label} className="flex items-center justify-between px-4 py-2.5">
                      <dt className="text-ink-muted">{label}</dt>
                      <dd className="flex items-center gap-2">
                        <span className={`h-1.5 w-1.5 rounded-full ${ok ? 'bg-emerald-500' : 'bg-amber-500'}`} />
                        {value}
                      </dd>
                    </div>
                  ))}
                </dl>
              </Panel>

              <Panel title="Activity">
                {activityLogs.length ? (
                  <ol className="px-4 py-3 space-y-3">
                    {activityLogs.slice(0, 6).map((log) => (
                      <li key={log.id} className="flex gap-3 text-sm">
                        <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-line-strong" />
                        <div className="min-w-0">
                          <p className="text-ink">{log.action}</p>
                          <p className="text-xs text-ink-faint">{log.actorName} · {timeAgo(log.timestamp)}</p>
                        </div>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <EmptyState title="No activity yet" />
                )}
              </Panel>
            </div>
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
};

export default DashboardPage;
