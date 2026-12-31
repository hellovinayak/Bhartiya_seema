/**
 * Incident detail: shows only what is actually recorded for the incident
 * (evidence, details, location, timeline) and the actions officers can take.
 */
import React, { useMemo, useState } from 'react';
import { format } from 'date-fns';
import { Check, Printer, Send, X } from 'lucide-react';
import { CircleMarker, MapContainer, TileLayer } from 'react-leaflet';
import { BorderIncident, User } from '../../types';
import { useAuth } from '../../contexts/AuthContext';
import { useAlerts } from '../../contexts/AlertContext';
import { useMapTiles } from '../../lib/googleTiles';
import { frameSrc } from '../../lib/backend';
import { SeverityBadge, StatusBadge, timeAgo } from '../ui';

interface IncidentDetailProps {
  incident: BorderIncident;
  onAddUpdate: (content: string, status?: BorderIncident['status']) => void;
}

const STEPS: { status: BorderIncident['status']; label: string }[] = [
  { status: 'reported', label: 'Reported' },
  { status: 'under-review', label: 'Under review' },
  { status: 'officer-assigned', label: 'Assigned' },
  { status: 'patrol-dispatched', label: 'Patrol out' },
  { status: 'resolved', label: 'Resolved' },
];
const stepIndex = (s: BorderIncident['status']) => {
  if (s === 'investigating') return 1;
  const i = STEPS.findIndex((x) => x.status === s);
  return i < 0 ? 0 : i;
};

/** Great-circle distance in km */
const distanceKm = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};

const Field: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="flex justify-between gap-4 py-2.5 text-sm">
    <dt className="text-ink-muted">{label}</dt>
    <dd className="text-right text-ink">{children}</dd>
  </div>
);

const IncidentDetail: React.FC<IncidentDetailProps> = ({ incident, onAddUpdate }) => {
  const { user } = useAuth();
  const { officers, updateIncident } = useAlerts();
  const { source: tiles } = useMapTiles('road');

  const [officerId, setOfficerId] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const location = incident.location ?? incident.coordinates;
  const closed = incident.status === 'resolved' || incident.status === 'false-alarm';
  const current = stepIndex(incident.status);
  const image = incident.media?.find((m) => m.type === 'image');

  const nameFor = (id: string) => officers.find((o) => o.id === id)?.name ?? (id === user?.id ? user.name : id);

  const nearby = useMemo(() => {
    return officers
      .filter((o: User) => o.role === 'officer' && o.location)
      .map((o) => ({ ...o, km: location ? distanceKm(location, o.location) : null }))
      .sort((a, b) => (a.km ?? Infinity) - (b.km ?? Infinity));
  }, [officers, location]);

  const pushUpdate = async (patch: Partial<BorderIncident>, content: string, status?: BorderIncident['status']) => {
    setBusy(true);
    try {
      await updateIncident(incident.id, {
        ...patch,
        ...(status ? { status } : {}),
        updates: [
          ...incident.updates,
          { id: `up_${Date.now()}`, content, timestamp: new Date().toISOString(), updatedBy: user?.id || 'officer', status },
        ],
      });
    } finally {
      setBusy(false);
    }
  };

  const dispatch = async () => {
    const officer = nearby.find((o) => o.id === officerId);
    if (!officer) return;
    await pushUpdate(
      { assignedTo: officer.id, assignedOfficer: officer.name },
      `Patrol dispatched: ${officer.rank} ${officer.name}${officer.km != null ? `, ${officer.km.toFixed(1)} km away` : ''}.`,
      'patrol-dispatched',
    );
    setOfficerId('');
  };

  const submitNote = (e: React.FormEvent) => {
    e.preventDefault();
    if (!note.trim()) return;
    onAddUpdate(note.trim());
    setNote('');
  };

  const timeline = [
    ...[...incident.updates]
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .map((u) => ({ ...u, first: false })),
    {
      id: 'created',
      content: 'Incident reported.',
      timestamp: incident.reportedAt,
      updatedBy: incident.reportedBy,
      status: 'reported' as BorderIncident['status'],
      first: true,
    },
  ];

  return (
    <div className="space-y-6">
      {/* Title */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold">{incident.title}</h1>
            <SeverityBadge severity={incident.severity} />
            <StatusBadge status={incident.status} />
          </div>
          <p className="mt-1 text-sm text-ink-muted">
            Reported {timeAgo(incident.reportedAt)} by {nameFor(incident.reportedBy)}
            {incident.zone && <> · {incident.zone}</>}
            <span className="text-ink-faint"> · #{incident.id.slice(-6)}</span>
          </p>
        </div>
        <button onClick={() => window.print()} className="btn btn-secondary print:hidden">
          <Printer className="h-4 w-4" /> Print
        </button>
      </div>

      {/* Progress */}
      {incident.status === 'false-alarm' ? (
        <div className="alert alert-warning mb-0 text-sm">Closed as a false alarm.</div>
      ) : (
        <ol className="panel grid grid-cols-5 overflow-hidden text-xs">
          {STEPS.map((step, i) => (
            <li
              key={step.status}
              className={`relative flex items-center gap-2 px-3 py-3 ${i > 0 ? 'border-l border-line' : ''} ${i <= current ? 'text-ink' : 'text-ink-faint'}`}
            >
              <span
                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[10px] ${
                  i < current ? 'border-army-green-700 bg-army-green-700 text-white'
                    : i === current ? 'border-army-green-700 text-army-green-800'
                      : 'border-line-strong'
                }`}
              >
                {i < current ? <Check className="h-3 w-3" /> : i + 1}
              </span>
              <span className={`hidden truncate sm:inline ${i === current ? 'font-medium' : ''}`}>{step.label}</span>
              {i === current && <span className="absolute inset-x-0 bottom-0 h-0.5 bg-army-green-700" />}
            </li>
          ))}
        </ol>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {/* Evidence */}
          <section className="panel overflow-hidden">
            <div className="panel-header"><h2 className="panel-title">Evidence</h2></div>
            {image ? (
              <figure>
                <img src={image.url.startsWith('/frames/') ? frameSrc(image.url) : image.url} alt={image.caption ?? 'Captured frame'} className="max-h-[460px] w-full bg-black object-contain" />
                <figcaption className="px-4 py-2 text-xs text-ink-muted">
                  {image.caption ?? 'Captured frame'} · {format(new Date(image.timestamp), 'dd MMM yyyy, HH:mm:ss')}
                </figcaption>
              </figure>
            ) : (
              <p className="px-4 py-10 text-center text-sm text-ink-faint">
                No image attached. Incidents opened from an alert include the captured camera frame.
              </p>
            )}
          </section>

          {/* Description */}
          <section className="panel">
            <div className="panel-header"><h2 className="panel-title">Description</h2></div>
            <p className="whitespace-pre-line px-4 py-4 text-sm leading-relaxed text-ink">{incident.description || '—'}</p>
          </section>

          {/* Timeline */}
          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">Timeline</h2>
              <span className="text-xs text-ink-faint">{timeline.length} {timeline.length === 1 ? 'entry' : 'entries'}</span>
            </div>
            <ol className="px-4 py-4">
              {timeline.map((u, i) => (
                <li key={u.id} className="relative flex gap-3 pb-5 last:pb-0">
                  {i < timeline.length - 1 && <span className="absolute bottom-0 left-[5px] top-4 w-px bg-line" />}
                  <span className={`relative mt-1.5 h-[11px] w-[11px] shrink-0 rounded-full border-2 bg-white ${i === 0 ? 'border-army-green-700' : 'border-line-strong'}`} />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm text-ink">{u.content}</p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-ink-faint">
                      {nameFor(u.updatedBy)} · {format(new Date(u.timestamp), 'dd MMM, HH:mm')}
                      {u.status && !u.first && <StatusBadge status={u.status} />}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
            <form onSubmit={submitNote} className="flex gap-2 border-t border-line p-3 print:hidden">
              <input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Add a note to the timeline…"
                className="form-input h-9"
                aria-label="Note"
              />
              <button type="submit" className="btn btn-secondary" disabled={!note.trim()}>
                <Send className="h-4 w-4" /> Add
              </button>
            </form>
          </section>
        </div>

        <aside className="space-y-6">
          {/* Actions */}
          {closed ? (
            <section className="panel p-4 text-sm print:hidden">
              <p className="text-ink-muted">This incident is closed.</p>
              <button
                className="btn btn-secondary mt-3 w-full"
                disabled={busy}
                onClick={() => pushUpdate({}, `Reopened by ${user?.name ?? 'officer'}.`, 'under-review')}
              >
                Reopen
              </button>
            </section>
          ) : (
            <section className="panel print:hidden">
              <div className="panel-header"><h2 className="panel-title">Respond</h2></div>
              <div className="space-y-4 p-4">
                <div>
                  <label htmlFor="dispatch-officer" className="form-label">Dispatch patrol</label>
                  <select id="dispatch-officer" value={officerId} onChange={(e) => setOfficerId(e.target.value)} className="form-input">
                    <option value="">Choose an officer…</option>
                    {nearby.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name} · {o.rank}{o.km != null ? ` · ${o.km.toFixed(1)} km` : ''}
                      </option>
                    ))}
                  </select>
                  <button onClick={dispatch} disabled={!officerId || busy} className="btn btn-primary mt-2 w-full">
                    Dispatch
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2 border-t border-line pt-4">
                  {incident.status !== 'under-review' && incident.status !== 'investigating' && (
                    <button
                      className="btn btn-secondary col-span-2"
                      disabled={busy}
                      onClick={() => pushUpdate({}, `Marked under review by ${user?.name ?? 'officer'}.`, 'under-review')}
                    >
                      Mark under review
                    </button>
                  )}
                  <button
                    className="btn btn-secondary"
                    disabled={busy}
                    onClick={() => pushUpdate({}, `Resolved by ${user?.name ?? 'officer'}.`, 'resolved')}
                  >
                    <Check className="h-4 w-4" /> Resolve
                  </button>
                  <button
                    className="btn btn-secondary"
                    disabled={busy}
                    onClick={() => pushUpdate({}, `Closed as false alarm by ${user?.name ?? 'officer'}.`, 'false-alarm')}
                  >
                    <X className="h-4 w-4" /> False alarm
                  </button>
                </div>
              </div>
            </section>
          )}

          {/* Details */}
          <section className="panel">
            <div className="panel-header"><h2 className="panel-title">Details</h2></div>
            <dl className="divide-y divide-line px-4">
              <Field label="Object"><span className="capitalize">{incident.objectType ?? incident.type ?? '—'}</span></Field>
              <Field label="AI confidence">{incident.aiConfidence != null ? `${Math.round(incident.aiConfidence)}%` : '—'}</Field>
              <Field label="Source">
                <span className="capitalize">{incident.source === 'yolo' ? 'AI camera' : incident.source ?? '—'}</span>
              </Field>
              <Field label="Assigned to">{incident.assignedOfficer ?? 'Unassigned'}</Field>
              <Field label="Reported">{format(new Date(incident.reportedAt), 'dd MMM yyyy, HH:mm')}</Field>
            </dl>
          </section>

          {/* Location */}
          <section className="panel overflow-hidden">
            <div className="panel-header">
              <h2 className="panel-title">Location</h2>
              {location && (
                <a
                  className="panel-link num"
                  href={`https://www.google.com/maps?q=${location.lat},${location.lng}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  {location.lat.toFixed(4)}, {location.lng.toFixed(4)}
                </a>
              )}
            </div>
            {location ? (
              <div className="isolate h-56">
                <MapContainer center={[location.lat, location.lng]} zoom={13} scrollWheelZoom={false} className="h-full w-full">
                  <TileLayer url={tiles.url} attribution={tiles.attribution} subdomains={tiles.subdomains ?? 'abc'} maxNativeZoom={tiles.maxZoom} />
                  <CircleMarker center={[location.lat, location.lng]} radius={8} pathOptions={{ color: '#fff', weight: 2, fillColor: '#b42318', fillOpacity: 1 }} />
                </MapContainer>
              </div>
            ) : (
              <p className="px-4 py-6 text-sm text-ink-faint">No coordinates recorded.</p>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
};

export default IncidentDetail;
