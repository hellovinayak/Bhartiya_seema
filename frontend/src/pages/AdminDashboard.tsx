import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertOctagon,
  BarChart3,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  LogOut,
  MailCheck,
  MailX,
  MapPin,
  MessageSquare,
  Radio,
  ShieldCheck,
  Trash2,
  Truck,
  Users,
} from 'lucide-react';
import Header from '../components/layout/Header';
import Footer from '../components/layout/Footer';
import { useAlerts } from '../contexts/AlertContext';
import type { IncidentUpdate } from '../types';
import { ADMIN_TOKEN_KEY, adminAuthHeaders, backendUrl } from '../lib/backend';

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

const SEVERITY_STYLES: Record<string, { tile: string; badge: string; bar: string }> = {
  critical: { tile: 'bg-red-600 text-white', badge: 'bg-red-50 text-red-700 border-red-200', bar: 'bg-red-500' },
  high: { tile: 'bg-orange-500 text-white', badge: 'bg-orange-50 text-orange-700 border-orange-200', bar: 'bg-orange-500' },
  medium: { tile: 'bg-amber-400 text-army-green-950', badge: 'bg-amber-50 text-amber-700 border-amber-200', bar: 'bg-amber-400' },
  low: { tile: 'bg-army-green-600 text-white', badge: 'bg-green-50 text-green-700 border-green-200', bar: 'bg-army-green-600' },
};

const ClassIcon: React.FC<{ cls: string; className?: string }> = ({ cls, className }) => {
  if (cls === 'person') return <Users className={className} />;
  if (VEHICLE_CLASSES.includes(cls)) return <Truck className={className} />;
  return <AlertOctagon className={className} />;
};

const DispatchRow: React.FC<{ report: AdminReport; onOpenFrame: (url: string) => void }> = ({ report, onOpenFrame }) => {
  const style = SEVERITY_STYLES[report.severity] || SEVERITY_STYLES.high;
  const frameSrc = report.frameUrl ? backendUrl(report.frameUrl) : null;
  const confidence = report.confidence != null ? Math.round(report.confidence) : null;

  return (
    <li className="group grid grid-cols-[auto,1fr] sm:grid-cols-[auto,1fr,auto] items-center gap-4 rounded-xl border border-gray-200 bg-white p-3 pr-4 transition hover:border-army-green-300 hover:shadow-md">
      <div className={`relative flex h-14 w-14 flex-col items-center justify-center rounded-lg ${style.tile}`}>
        <ClassIcon cls={report.cls} className="h-6 w-6" />
        <span className="absolute -top-2 -right-2 min-w-[1.5rem] rounded-full bg-army-green-950 px-1.5 py-0.5 text-center text-[11px] font-black text-army-gold tabular-nums ring-2 ring-white">
          {report.count}
        </span>
      </div>

      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-headline text-base font-black uppercase tracking-wide text-army-green-900">
            {report.cls}
          </p>
          <span className={`rounded border px-1.5 py-0.5 text-[9px] font-black uppercase tracking-widest ${style.badge}`}>
            {report.severity}
          </span>
          <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-widest text-slate-600">
            {report.source === 'manual' ? 'Manual report' : 'YOLO'}
          </span>
        </div>

        <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-600">
          <span className="inline-flex items-center gap-1 font-mono tabular-nums">
            <Clock className="h-3.5 w-3.5 text-army-gold" />
            {formatTimestamp(report.timestamp)}
          </span>
          <span className="inline-flex min-w-0 items-center gap-1">
            <MapPin className="h-3.5 w-3.5 flex-shrink-0 text-army-gold" />
            <span className="truncate">{report.location}</span>
          </span>
          {report.emailSent !== undefined && (
            <span className={`inline-flex items-center gap-1 ${report.emailSent ? 'text-green-700' : 'text-gray-400'}`}>
              {report.emailSent ? <MailCheck className="h-3.5 w-3.5" /> : <MailX className="h-3.5 w-3.5" />}
              {report.emailSent ? 'Email sent' : 'No email'}
            </span>
          )}
        </div>

        {confidence != null && (
          <div className="mt-2 flex items-center gap-2">
            <div className="h-1.5 w-full max-w-[220px] overflow-hidden rounded-full bg-gray-100">
              <div className={`h-full rounded-full ${style.bar}`} style={{ width: `${Math.min(100, confidence)}%` }} />
            </div>
            <span className="text-[10px] font-mono font-bold text-gray-500 tabular-nums">{confidence}% conf.</span>
          </div>
        )}
      </div>

      {frameSrc ? (
        <button
          type="button"
          onClick={() => onOpenFrame(frameSrc)}
          className="col-span-2 sm:col-span-1 overflow-hidden rounded-lg border border-gray-200 bg-slate-900 sm:h-16 sm:w-24 focus:outline-none focus:ring-2 focus:ring-army-gold"
          title="Open captured frame"
        >
          <img src={frameSrc} alt={`Captured frame: ${report.cls}`} loading="lazy" className="h-28 w-full object-cover sm:h-full transition group-hover:scale-105" />
        </button>
      ) : (
        <div className="hidden sm:flex h-16 w-24 items-center justify-center rounded-lg border border-dashed border-gray-200 text-[9px] font-mono uppercase text-gray-400">
          No frame
        </div>
      )}
    </li>
  );
};

type TimelineUpdate = {
  id: string;
  content: string;
  timestamp: string;
  status?: IncidentUpdate['status'];
  alertTitle: string;
};

const AdminStatCard: React.FC<{
  label: string;
  value: number | string;
  icon: React.ReactNode;
  accent: string;
  subtext: string;
}> = ({ label, value, icon, accent, subtext }) => (
  <div className={`bg-white rounded-lg shadow-md p-4 border-l-4 ${accent} transition hover:shadow-lg duration-200`}>
    <div className="flex items-center justify-between gap-3">
      <div>
        <p className="text-[10px] text-gray-400 uppercase tracking-widest font-black">{label}</p>
        <p className="text-3xl font-headline font-black text-army-green-900 tabular-nums">{value}</p>
        <p className="text-[10px] text-gray-500 font-mono mt-0.5">{subtext}</p>
      </div>
      <div className="p-3 rounded-full bg-army-khaki-100 text-army-green-800">
        {icon}
      </div>
    </div>
  </div>
);

const formatTimestamp = (value: string) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;

  return date.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const csvCell = (value: string | number) => `"${String(value).replace(/"/g, '""')}"`;

const AdminDashboard: React.FC = () => {
  const navigate = useNavigate();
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

  useEffect(() => {
    const token = sessionStorage.getItem('adminToken');
    if (!token) {
      navigate('/admin/login');
    }
  }, [navigate]);

  const exportToCSV = () => {
    if (reports.length === 0) return;

    const header = ['Timestamp', 'Location', 'Class', 'Count'];
    const rows = reports.flatMap((report) =>
      Object.entries(report.counts).map(([cls, count]) =>
        [report.timestamp, report.location, cls, count].map(csvCell).join(',')
      )
    );
    const csv = [header.map(csvCell).join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bhartiya_seema_intel_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleLogout = () => {
    // Revoke the token on the server too (best effort)
    fetch(backendUrl('/logout'), { method: 'POST', headers: adminAuthHeaders() }).catch(() => {});
    sessionStorage.removeItem(ADMIN_TOKEN_KEY);
    navigate('/admin/login');
  };

  const totalSignatures = stats.total_people + stats.total_vehicles;
  const visibleReports = reports.filter(
    (STREAM_FILTERS.find((filter) => filter.id === streamFilter) ?? STREAM_FILTERS[0]).match,
  );

  useEffect(() => {
    if (!openFrame) return;
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && setOpenFrame(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openFrame]);

  return (
    <div className="min-h-screen flex flex-col">
      <Header />

      <main className="flex-grow bg-army-khaki-50 py-6">
        <div className="container mx-auto px-4">
          <section className="bg-army-green-800 text-white rounded-lg shadow-army p-6 mb-6 border-l-4 border-army-gold overflow-hidden relative">
            <div className="absolute right-4 top-4 opacity-10">
              <ShieldCheck className="h-28 w-28 text-army-gold" />
            </div>
            <div className="relative flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
              <div>
                <span className="text-army-gold text-xs font-semibold uppercase tracking-wider font-mono flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-army-gold animate-ping" />
                  ADMIN COMMAND CENTER
                </span>
                <h1 className="text-3xl font-headline font-bold mt-1">Mission Control Dashboard</h1>
                <p className="text-army-khaki-200 text-xs font-mono">
                  Classified access active &bull; Sector 7G &bull; Live surveillance intelligence
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  onClick={clearAlerts}
                  className="btn bg-army-red-600 text-white hover:bg-army-red-700 flex items-center font-bold text-xs py-2"
                >
                  <Trash2 className="h-4 w-4 mr-2" />
                  Clear Feed
                </button>
                <button
                  onClick={exportToCSV}
                  className="btn bg-army-gold text-army-green-950 hover:bg-army-gold/80 flex items-center font-bold text-xs py-2"
                >
                  <Download className="h-4 w-4 mr-2" />
                  Export Intel
                </button>
                <button
                  onClick={handleLogout}
                  className="btn btn-secondary flex items-center font-bold text-xs py-2"
                >
                  <LogOut className="h-4 w-4 mr-2" />
                  Logout
                </button>
              </div>
            </div>
          </section>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
            <AdminStatCard
              label="Total Persons"
              value={stats.total_people.toString().padStart(3, '0')}
              icon={<Users className="h-6 w-6" />}
              accent="border-green-500"
              subtext="Confirmed person signatures"
            />
            <AdminStatCard
              label="Total Vehicles"
              value={stats.total_vehicles.toString().padStart(3, '0')}
              icon={<Truck className="h-6 w-6" />}
              accent="border-blue-500"
              subtext="Confirmed vehicle signatures"
            />
            <AdminStatCard
              label="Total Signatures"
              value={totalSignatures.toString().padStart(3, '0')}
              icon={<ShieldCheck className="h-6 w-6" />}
              accent="border-amber-500"
              subtext="YOLO/camera intelligence total"
            />
            <AdminStatCard
              label="Reports Authored"
              value={reports.length.toString().padStart(3, '0')}
              icon={<FileText className="h-6 w-6" />}
              accent="border-saffron"
              subtext="Exportable admin records"
            />
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
            <section className="xl:col-span-2 bg-white rounded-lg shadow-md border border-gray-200 overflow-hidden">
              <div className="p-5 border-b border-gray-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <h2 className="text-sm font-headline font-bold uppercase tracking-wider text-army-green-800 flex items-center gap-2">
                  <BarChart3 className="h-5 w-5 text-army-green-700" />
                  Tactical Dispatch Stream
                </h2>
                <span className="inline-flex items-center rounded-full bg-green-50 px-3 py-1 text-[10px] font-mono font-bold uppercase tracking-wider text-green-700 border border-green-200">
                  <Radio className="h-3.5 w-3.5 mr-1.5 animate-pulse" />
                  Live feed
                </span>
              </div>

              <div className="px-5 pt-4 flex flex-wrap gap-2" role="tablist" aria-label="Filter dispatch stream">
                {STREAM_FILTERS.map((filter) => {
                  const count = reports.filter(filter.match).length;
                  const active = streamFilter === filter.id;
                  return (
                    <button
                      key={filter.id}
                      role="tab"
                      aria-selected={active}
                      onClick={() => setStreamFilter(filter.id)}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold transition ${
                        active
                          ? 'border-army-green-800 bg-army-green-800 text-army-gold'
                          : 'border-gray-200 bg-white text-gray-600 hover:border-army-green-300'
                      }`}
                    >
                      {filter.label}
                      <span className={`rounded-full px-1.5 text-[10px] tabular-nums ${active ? 'bg-army-gold/20' : 'bg-gray-100'}`}>{count}</span>
                    </button>
                  );
                })}
              </div>

              <div className="p-5">
                {visibleReports.length > 0 ? (
                  <ul className="space-y-3 max-h-[640px] overflow-y-auto pr-1 custom-scrollbar">
                    {visibleReports.map((report) => (
                      <DispatchRow key={report.id} report={report} onOpenFrame={setOpenFrame} />
                    ))}
                  </ul>
                ) : (
                  <div className="min-h-[280px] flex flex-col items-center justify-center text-center text-gray-500">
                    <FileText className="h-12 w-12 text-army-green-200 mb-3" />
                    <p className="text-sm font-bold text-army-green-900">
                      {reports.length ? 'No records match this filter' : 'No live surveillance records yet'}
                    </p>
                    <p className="text-xs mt-1 max-w-md">
                      Admin reports appear here only after YOLO/camera detections create real alerts.
                    </p>
                  </div>
                )}
              </div>
            </section>

            <aside className="space-y-6">
              <section className="bg-white rounded-lg shadow-md border border-gray-200 overflow-hidden">
                <div className="p-5 border-b border-gray-200">
                  <h2 className="text-sm font-headline font-bold uppercase tracking-wider text-army-green-800 flex items-center gap-2">
                    <MessageSquare className="h-5 w-5 text-army-green-700" />
                    Field Officer Comms
                  </h2>
                </div>

                <div className="p-5">
                  {timelineUpdates.length > 0 ? (
                    <div className="space-y-3">
                      {timelineUpdates.map((update) => (
                        <div
                          key={update.id}
                          className={`rounded-lg border-l-4 p-3 ${
                            update.status === 'resolved'
                              ? 'bg-green-50 border-green-500'
                              : update.status === 'investigating'
                                ? 'bg-amber-50 border-amber-500'
                                : 'bg-army-khaki-50 border-army-gold'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-3 mb-2">
                            <span className="text-[10px] font-mono text-gray-500">
                              {formatTimestamp(update.timestamp)}
                            </span>
                            {update.status === 'resolved' ? (
                              <CheckCircle2 className="h-4 w-4 text-green-600" />
                            ) : update.status === 'investigating' ? (
                              <AlertOctagon className="h-4 w-4 text-amber-600" />
                            ) : (
                              <Activity className="h-4 w-4 text-army-green-700" />
                            )}
                          </div>
                          <p className="text-sm text-gray-800 leading-relaxed font-semibold">{update.content}</p>
                          <p className="text-[10px] text-gray-500 mt-2 font-mono">Ref: {update.alertTitle}</p>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="min-h-[180px] flex flex-col items-center justify-center text-center text-gray-500">
                      <MessageSquare className="h-10 w-10 text-army-green-200 mb-3" />
                      <p className="text-sm font-bold text-army-green-900">No active memos</p>
                      <p className="text-xs mt-1">Officer updates will appear after field review.</p>
                    </div>
                  )}
                </div>
              </section>

              <section className="bg-white rounded-lg shadow-md border border-gray-200 p-5">
                <h2 className="text-sm font-headline font-bold uppercase tracking-wider text-army-green-800 flex items-center gap-2 mb-4">
                  <ShieldCheck className="h-5 w-5 text-army-gold" />
                  Command Directives
                </h2>
                <div className="space-y-3">
                  {[
                    'Confirm all boundary calibration before night surveillance begins.',
                    'Dispatch patrol review only after camera or YOLO confidence is recorded.',
                    'Export intel at shift handover for command archive review.',
                  ].map((directive) => (
                    <div key={directive} className="flex gap-3 rounded-md bg-army-khaki-50 border border-army-khaki-200 p-3">
                      <span className="mt-1 h-2 w-2 rounded-full bg-army-gold flex-shrink-0" />
                      <p className="text-xs text-gray-700 leading-relaxed font-semibold">{directive}</p>
                    </div>
                  ))}
                </div>
              </section>

              <section className="bg-army-green-950 text-army-khaki-100 rounded-lg shadow-md p-5 border border-army-gold/30 overflow-hidden relative">
                <div className="absolute right-0 top-0 opacity-10">
                  <ShieldCheck className="h-28 w-28 text-army-gold" />
                </div>
                <div className="relative">
                  <h2 className="text-sm font-headline font-bold uppercase tracking-wider flex items-center gap-2 mb-4">
                    <MapPin className="h-5 w-5 text-army-gold" />
                    Sector Map Overlays
                  </h2>
                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div className="rounded-md border border-army-gold/20 bg-army-green-900/80 p-3">
                      <p className="text-army-gold font-headline font-black text-2xl">{reports.length}</p>
                      <p className="text-army-khaki-200 font-mono">active reports</p>
                    </div>
                    <div className="rounded-md border border-army-gold/20 bg-army-green-900/80 p-3">
                      <p className="text-army-gold font-headline font-black text-2xl">{totalSignatures}</p>
                      <p className="text-army-khaki-200 font-mono">signatures</p>
                    </div>
                  </div>
                  <p className="mt-4 text-[10px] leading-relaxed text-army-khaki-200 font-mono">
                    Session totals are evaluated from live surveillance alerts and officer-confirmed incident updates.
                  </p>
                </div>
              </section>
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
          <img src={openFrame} alt="Captured alert frame" className="max-h-[85vh] max-w-full rounded-lg shadow-2xl" />
          <button className="absolute top-4 right-4 rounded-full bg-white/10 px-3 py-1 text-sm font-bold text-white hover:bg-white/20">
            Close ✕
          </button>
        </div>
      )}

      <Footer />
    </div>
  );
};

export default AdminDashboard;
