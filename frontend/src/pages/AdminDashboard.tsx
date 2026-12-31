import React, { useEffect, useMemo, useState } from 'react';
import { Download, MailCheck, Trash2, X } from 'lucide-react';
import Header from '../components/layout/Header';
import Footer from '../components/layout/Footer';
import { useAlerts } from '../contexts/AlertContext';
import type { IncidentUpdate } from '../types';
import { frameSrc as toFrameSrc } from '../lib/backend';
import { EmptyState, PageHeader, Panel, SeverityBadge, StatusBadge, timeAgo } from '../components/ui';

type AdminReport = {
  id: string;
  timestamp: string;
  location: string;
  counts: Record<string, number>;
  cls: string;
  count: number;
  confidence?: number;
  source: 'yolo' | 'manual';
  severity: string;
  frameUrl?: string;
  emailSent?: boolean;
};

type StreamFilter = 'all' | 'people' | 'vehicles' | 'manual';

const VEHICLE_CLASSES = ['car', 'truck', 'motorcycle', 'bus', 'bicycle', 'vehicle'];

const STREAM_FILTERS: { id: StreamFilter; label: string; match: (r: AdminReport) => boolean }[] = [
  { id: 'all', label: 'All', match: () => true },
  { id: 'people', label: 'People', match: (r) => r.cls === 'person' },
  { id: 'vehicles', label: 'Vehicles', match: (r) => VEHICLE_CLASSES.includes(r.cls) },
  { id: 'manual', label: 'Manual', match: (r) => r.source === 'manual' },
];

type TimelineUpdate = {
  id: string;
  content: string;
  timestamp: string;
  status?: IncidentUpdate['status'];
  alertTitle: string;
};

const formatTimestamp = (value: string) =>
  new Date(value).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });

const csvCell = (value: string | number) => `"${String(value).replace(/"/g, '""')}"`;

const Kpi: React.FC<{ label: string; value: number; note: string }> = ({ label, value, note }) => (
  <div className="px-5 py-4">
    <p className="text-xs text-ink-muted">{label}</p>
    <p className="mt-1 text-[28px] font-semibold leading-none num">{value}</p>
    <p className="mt-2 text-xs text-ink-faint">{note}</p>
  </div>
);

const AdminDashboard: React.FC = () => {
  const { alerts, clearAlerts } = useAlerts();
  const [locationNames, setLocationNames] = useState<Record<string, string>>({});
  const [streamFilter, setStreamFilter] = useState<StreamFilter>('all');
  const [openFrame, setOpenFrame] = useState<string | null>(null);

  const stats = useMemo(() => {
    let people = 0;
    let vehicles = 0;

    alerts.forEach((alert) => {
      const cls = (alert.detected_class || '').toLowerCase();
      const count = alert.detected_count || 1;

      if (cls === 'person') {
        people += count;
      } else if (['car', 'truck', 'motorcycle', 'bus', 'bicycle', 'vehicle'].includes(cls)) {
        vehicles += count;
      }
    });

    return { total_people: people, total_vehicles: vehicles };
  }, [alerts]);

  const reports = useMemo<AdminReport[]>(() => {
    return alerts.map((alert) => ({
      id: alert.id,
      timestamp: alert.timestamp || new Date().toISOString(),
      location: locationNames[alert.id]
        || (alert.location ? `${alert.location.lat.toFixed(2)}, ${alert.location.lng.toFixed(2)}` : 'Unknown sector'),
      counts: {
        [alert.detected_class || 'unknown']: alert.detected_count || 1,
      },
      cls: (alert.detected_class || 'unknown').toLowerCase(),
      count: alert.detected_count || 1,
      confidence: alert.confidence,
      source: alert.source === 'manual' ? 'manual' : 'yolo',
      severity: alert.severity || 'high',
      frameUrl: alert.frameUrl,
      emailSent: alert.emailSent,
    }));
  }, [alerts, locationNames]);

  const timelineUpdates = useMemo<TimelineUpdate[]>(() => {
    const allUpdates: TimelineUpdate[] = [];

    alerts.forEach((alert) => {
      if (!alert.updates?.length) return;

      alert.updates.forEach((update) => {
        allUpdates.push({
          ...update,
          alertTitle: alert.title,
        });
      });
    });

    return allUpdates.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  }, [alerts]);

  useEffect(() => {
    const pending = alerts.filter(
      (alert) => alert.location?.lat && alert.location?.lng && !locationNames[alert.id]
    );

    if (pending.length === 0) return;

    let i = 0;
    const timer = setInterval(() => {
      if (i >= pending.length) {
        clearInterval(timer);
        return;
      }

      const alert = pending[i++];
      fetch(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${alert.location!.lat}&lon=${alert.location!.lng}`)
        .then((res) => res.json())
        .then((data) => {
          if (!data?.address) return;

          const place = data.address.city || data.address.town || data.address.village || data.address.county || 'Unknown';
          const state = data.address.state || data.address.country || '';
          setLocationNames((prev) => ({ ...prev, [alert.id]: `${place}, ${state}` }));
        })
        .catch(() => {});
    }, 1100);

    return () => clearInterval(timer);
  }, [alerts]); // eslint-disable-line react-hooks/exhaustive-deps


  const exportToCSV = () => {
    if (reports.length === 0) return;

    const header = ['Timestamp', 'Location', 'Class', 'Count', 'Confidence', 'Source', 'Email sent'];
    const rows = reports.flatMap((report) =>
      Object.entries(report.counts).map(([cls, count]) =>
        [report.timestamp, report.location, cls, count, report.confidence != null ? Math.round(report.confidence) : '', report.source, report.emailSent ? 'yes' : 'no']
          .map(csvCell)
          .join(',')
      )
    );
    const csv = [header.map(csvCell).join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `alerts_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const visibleReports = reports.filter(
    (STREAM_FILTERS.find((filter) => filter.id === streamFilter) ?? STREAM_FILTERS[0]).match,
  );

  const emailsSent = reports.filter((r) => r.emailSent).length;

  const byClass = useMemo(() => {
    const totals: Record<string, number> = {};
    reports.forEach((r) => { totals[r.cls] = (totals[r.cls] ?? 0) + 1; });
    return Object.entries(totals).sort((a, b) => b[1] - a[1]);
  }, [reports]);
  const maxClass = byClass[0]?.[1] ?? 1;

  useEffect(() => {
    if (!openFrame) return;
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && setOpenFrame(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openFrame]);

  const handleClear = () => {
    if (confirm('Hide all current alerts from this feed? They stay in the backend records.')) clearAlerts();
  };

  return (
    <div className="min-h-screen flex flex-col">
      <Header />

      <main className="flex-grow px-4 py-6 lg:px-6">
        <div className="mx-auto max-w-[1400px]">
          <PageHeader
            title="Command"
            subtitle="Every alert from every camera, with captured frames and email status."
            actions={
              <>
                <button onClick={handleClear} className="btn btn-secondary" disabled={!reports.length}>
                  <Trash2 className="h-4 w-4" /> Clear feed
                </button>
                <button onClick={exportToCSV} className="btn btn-primary" disabled={!reports.length}>
                  <Download className="h-4 w-4" /> Export CSV
                </button>
              </>
            }
          />

          <section className="panel grid grid-cols-2 lg:grid-cols-4 [&>*]:border-line max-lg:[&>*:nth-child(odd)]:border-r max-lg:[&>*:nth-child(-n+2)]:border-b lg:[&>*:not(:last-child)]:border-r">
            <Kpi label="Alerts" value={reports.length} note={`${reports.filter((r) => r.source === 'manual').length} filed by officers`} />
            <Kpi label="People detected" value={stats.total_people} note="Sum of counts across alerts" />
            <Kpi label="Vehicles detected" value={stats.total_vehicles} note="Cars, trucks, buses, bikes" />
            <Kpi label="Email alerts sent" value={emailsSent} note={reports.length ? `${Math.round((emailsSent / reports.length) * 100)}% of alerts` : '—'} />
          </section>

          <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-12">
            <section className="panel overflow-hidden xl:col-span-8">
              <div className="panel-header">
                <h2 className="panel-title">Alert stream</h2>
                <div className="flex gap-1" role="tablist">
                  {STREAM_FILTERS.map((filter) => {
                    const count = reports.filter(filter.match).length;
                    const active = streamFilter === filter.id;
                    return (
                      <button
                        key={filter.id}
                        role="tab"
                        aria-selected={active}
                        onClick={() => setStreamFilter(filter.id)}
                        className={`h-7 rounded-md px-2.5 text-xs ${active ? 'bg-army-green-800 text-white' : 'text-ink-muted hover:bg-black/5'}`}
                      >
                        {filter.label} <span className={`num ${active ? 'text-white/70' : 'text-ink-faint'}`}>{count}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {visibleReports.length === 0 ? (
                <EmptyState title="No alerts in this view" />
              ) : (
                <div className="max-h-[640px] overflow-auto">
                  <table className="w-full text-sm">
                    <thead className="sticky top-0 z-10 bg-white">
                      <tr className="border-b border-line text-left text-xs text-ink-muted">
                        <th className="px-4 py-2.5 font-medium">Detection</th>
                        <th className="px-4 py-2.5 font-medium">Location</th>
                        <th className="px-4 py-2.5 font-medium text-right">Conf.</th>
                        <th className="px-4 py-2.5 font-medium">Email</th>
                        <th className="px-4 py-2.5 font-medium text-right">Time</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {visibleReports.map((r) => {
                        const src = r.frameUrl ? toFrameSrc(r.frameUrl) : null;
                        return (
                          <tr key={r.id} className="hover:bg-gray-50">
                            <td className="px-4 py-2.5">
                              <div className="flex items-center gap-3">
                                {src ? (
                                  <button onClick={() => setOpenFrame(src)} className="shrink-0" aria-label="Open captured frame">
                                    <img src={src} alt="" loading="lazy" className="h-10 w-14 rounded object-cover bg-gray-100 hover:opacity-90" />
                                  </button>
                                ) : (
                                  <span className="flex h-10 w-14 shrink-0 items-center justify-center rounded border border-dashed border-line text-[10px] text-ink-faint">
                                    {r.source === 'manual' ? 'Report' : '—'}
                                  </span>
                                )}
                                <div>
                                  <div className="flex items-center gap-2">
                                    <span className="font-medium capitalize text-ink">{r.cls}{r.count > 1 ? ` × ${r.count}` : ''}</span>
                                    <SeverityBadge severity={r.severity} />
                                  </div>
                                  <span className="text-xs text-ink-faint">{r.source === 'manual' ? 'Officer report' : 'AI camera'}</span>
                                </div>
                              </div>
                            </td>
                            <td className="px-4 py-2.5 text-ink-muted whitespace-nowrap">{r.location}</td>
                            <td className="px-4 py-2.5 text-right num">{r.confidence != null ? `${Math.round(r.confidence)}%` : '—'}</td>
                            <td className="px-4 py-2.5">
                              {r.emailSent ? (
                                <span className="inline-flex items-center gap-1 text-xs text-emerald-700"><MailCheck className="h-3.5 w-3.5" /> Sent</span>
                              ) : (
                                <span className="text-xs text-ink-faint">Not sent</span>
                              )}
                            </td>
                            <td className="px-4 py-2.5 text-right whitespace-nowrap">
                              <span className="block num text-ink">{formatTimestamp(r.timestamp)}</span>
                              <span className="text-xs text-ink-faint">{timeAgo(r.timestamp)}</span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <aside className="space-y-6 xl:col-span-4">
              <Panel title="Alerts by object">
                {byClass.length ? (
                  <ul className="space-y-3 px-4 py-4">
                    {byClass.map(([cls, n]) => (
                      <li key={cls}>
                        <div className="flex justify-between text-sm">
                          <span className="capitalize text-ink">{cls}</span>
                          <span className="num text-ink-muted">{n}</span>
                        </div>
                        <div className="mt-1 h-1.5 rounded-full bg-gray-100">
                          <div className="h-1.5 rounded-full bg-army-green-700" style={{ width: `${(n / maxClass) * 100}%` }} />
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <EmptyState title="No data yet" />
                )}
              </Panel>

              <Panel title="Officer updates">
                {timelineUpdates.length ? (
                  <ol className="divide-y divide-line">
                    {timelineUpdates.slice(0, 8).map((u) => (
                      <li key={u.id} className="px-4 py-3 text-sm">
                        <p className="text-ink">{u.content}</p>
                        <p className="mt-1 flex items-center gap-2 text-xs text-ink-faint">
                          {u.alertTitle} · {timeAgo(u.timestamp)}
                          {u.status && <StatusBadge status={u.status} />}
                        </p>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <EmptyState title="No updates yet" hint="Notes officers add to alerts show up here." />
                )}
              </Panel>
            </aside>
          </div>
        </div>
      </main>

      {openFrame && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Captured frame"
          className="fixed inset-0 z-[2000] flex items-center justify-center bg-black/80 p-4"
          onClick={() => setOpenFrame(null)}
        >
          <img src={openFrame} alt="Captured alert frame" className="max-h-[85vh] max-w-full rounded" />
          <button className="absolute right-4 top-4 rounded p-2 text-white/80 hover:bg-white/10" aria-label="Close">
            <X className="h-5 w-5" />
          </button>
        </div>
      )}

      <Footer />
    </div>
  );
};

export default AdminDashboard;
