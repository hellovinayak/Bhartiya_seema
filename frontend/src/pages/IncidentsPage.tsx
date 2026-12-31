import React, { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Check, Download, Plus, Search, Trash2, X } from 'lucide-react';
import Header from '../components/layout/Header';
import Footer from '../components/layout/Footer';
import { useAuth } from '../contexts/AuthContext';
import { useAlerts } from '../contexts/AlertContext';
import { BorderIncident, DetectionLabel } from '../types';
import { EmptyState, PageHeader, SeverityBadge, StatusBadge, timeAgo } from '../components/ui';

const PAGE_SIZE = 15;

const STATUS_OPTIONS: [BorderIncident['status'], string][] = [
  ['reported', 'New'],
  ['investigating', 'Investigating'],
  ['under-review', 'Under review'],
  ['officer-assigned', 'Assigned'],
  ['patrol-dispatched', 'Patrol out'],
  ['resolved', 'Resolved'],
  ['false-alarm', 'False alarm'],
];

const IncidentsPage: React.FC = () => {
  const { user, hasRole } = useAuth();
  const { incidents, officers, sectors, updateIncident, deleteIncident, loading } = useAlerts();
  const navigate = useNavigate();

  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<BorderIncident['status'] | 'all' | 'open'>('open');
  const [severityFilter, setSeverityFilter] = useState<BorderIncident['severity'] | 'all'>('all');
  const [zoneFilter, setZoneFilter] = useState('all');
  const [objectFilter, setObjectFilter] = useState<DetectionLabel | 'all'>('all');
  const [dateFilter, setDateFilter] = useState('all');
  const [sortMode, setSortMode] = useState<'newest' | 'priority'>('newest');
  const [page, setPage] = useState(1);

  const counts = useMemo(() => {
    const open = incidents.filter((i) => i.status !== 'resolved' && i.status !== 'false-alarm');
    return {
      open: open.length,
      critical: open.filter((i) => i.severity === 'critical').length,
      unassigned: open.filter((i) => !i.assignedTo && !i.assignedOfficer).length,
      resolved: incidents.filter((i) => i.status === 'resolved').length,
    };
  }, [incidents]);

  const objectTypes = useMemo(
    () => Array.from(new Set(incidents.map((incident) => incident.objectType).filter(Boolean))) as DetectionLabel[],
    [incidents],
  );

  const filteredIncidents = useMemo(() => {
    const oneDay = 24 * 60 * 60 * 1000;
    const sevenDays = 7 * oneDay;
    return incidents.filter((incident) => {
      const searchable = `${incident.title} ${incident.description} ${incident.zone || ''} ${incident.objectType || ''} ${incident.assignedOfficer || ''}`.toLowerCase();
      const age = Date.now() - new Date(incident.reportedAt).getTime();
      return (
        (!searchTerm || searchable.includes(searchTerm.toLowerCase())) &&
        (statusFilter === 'all' || (statusFilter === 'open' ? incident.status !== 'resolved' && incident.status !== 'false-alarm' : incident.status === statusFilter)) &&
        (severityFilter === 'all' || incident.severity === severityFilter) &&
        (zoneFilter === 'all' || incident.zone === zoneFilter) &&
        (objectFilter === 'all' || incident.objectType === objectFilter) &&
        (dateFilter === 'all' || (dateFilter === '24h' && age <= oneDay) || (dateFilter === '7d' && age <= sevenDays))
      );
    });
  }, [dateFilter, incidents, objectFilter, searchTerm, severityFilter, statusFilter, zoneFilter]);

  const sortedIncidents = useMemo(() => {
    const severityRank: Record<BorderIncident['severity'], number> = { critical: 4, high: 3, medium: 2, low: 1 };
    return [...filteredIncidents].sort((a, b) => {
      if (sortMode === 'priority') return severityRank[b.severity] - severityRank[a.severity];
      return new Date(b.reportedAt).getTime() - new Date(a.reportedAt).getTime();
    });
  }, [filteredIncidents, sortMode]);

  const totalPages = Math.max(1, Math.ceil(sortedIncidents.length / PAGE_SIZE));
  const pagedIncidents = sortedIncidents.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const resetFilters = () => {
    setSearchTerm('');
    setStatusFilter('open');
    setSeverityFilter('all');
    setZoneFilter('all');
    setObjectFilter('all');
    setDateFilter('all');
    setPage(1);
  };

  const exportReport = () => {
    const rows = sortedIncidents.map((incident) => ({
      incidentId: incident.id,
      title: incident.title,
      description: incident.description,
      objectType: incident.objectType || incident.type,
      priority: incident.severity,
      status: incident.status,
      coordinates: incident.location ? `${incident.location.lat}, ${incident.location.lng}` : 'N/A',
      zone: incident.zone,
      assignedOfficer: incident.assignedOfficer || 'Unassigned',
      aiConfidence: `${incident.aiConfidence || 0}%`,
      severityScore: `${incident.severityScore || 0}/100`,
      reportedAt: incident.reportedAt,
      updatesCount: incident.updates.length
    }));
    const blob = new Blob([JSON.stringify(rows, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `incidents-${Date.now()}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const assignOfficer = async (incident: BorderIncident, officerId: string) => {
    const officer = officers.find((item) => item.id === officerId);
    await updateIncident(incident.id, {
      assignedTo: officerId,
      assignedOfficer: officer?.name || officerId,
      status: incident.status === 'reported' ? 'officer-assigned' : incident.status,
      updates: [
        ...incident.updates,
        {
          id: `assign_${Date.now()}`,
          content: `Assigned to ${officer?.name || officerId} (${officer?.rank || 'Field Officer'}) by ${user?.name ?? 'command'}.`,
          timestamp: new Date().toISOString(),
          updatedBy: user?.id || 'command',
          status: incident.status === 'reported' ? 'officer-assigned' : incident.status,
        },
      ],
    });
  };

  const resolve = (incident: BorderIncident) =>
    updateIncident(incident.id, {
      status: 'resolved',
      updates: [
        ...incident.updates,
        {
          id: `resolve_${Date.now()}`,
          content: `Marked resolved by ${user?.name ?? 'officer'}.`,
          timestamp: new Date().toISOString(),
          updatedBy: user?.id || 'officer',
          status: 'resolved',
        },
      ],
    });

  const filtersActive =
    searchTerm || statusFilter !== 'open' || severityFilter !== 'all' || zoneFilter !== 'all' || objectFilter !== 'all' || dateFilter !== 'all';

  const zones = sectors.length ? sectors.map((s) => s.name) : Array.from(new Set(incidents.map((i) => i.zone).filter(Boolean))) as string[];

  return (
    <div className="min-h-screen flex flex-col">
      <Header />

      <main className="flex-grow px-4 lg:px-6 py-6">
        <div className="mx-auto max-w-[1400px]">
          <PageHeader
            title="Incidents"
            subtitle={
              <>
                {counts.open} open
                {counts.critical > 0 && <> · <span className="text-sev-critical">{counts.critical} critical</span></>}
                {' '}· {counts.unassigned} unassigned · {counts.resolved} resolved
              </>
            }
            actions={
              <>
                <button onClick={exportReport} className="btn btn-secondary" disabled={!sortedIncidents.length}>
                  <Download className="h-4 w-4" /> Export
                </button>
                <button onClick={() => navigate('/incidents/new')} className="btn btn-primary">
                  <Plus className="h-4 w-4" /> New incident
                </button>
              </>
            }
          />

          <section className="panel">
            {/* Toolbar */}
            <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
              <div className="relative min-w-[220px] flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
                <input
                  type="search"
                  value={searchTerm}
                  onChange={(e) => { setSearchTerm(e.target.value); setPage(1); }}
                  placeholder="Search title, zone, officer…"
                  className="form-input h-9 pl-9"
                  aria-label="Search incidents"
                />
              </div>
              <select aria-label="Status" value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value as typeof statusFilter); setPage(1); }} className="form-input h-9 w-auto">
                <option value="open">Open</option>
                <option value="all">All statuses</option>
                {STATUS_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
              <select aria-label="Severity" value={severityFilter} onChange={(e) => { setSeverityFilter(e.target.value as typeof severityFilter); setPage(1); }} className="form-input h-9 w-auto">
                <option value="all">Any severity</option>
                <option value="critical">Critical</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>
              <select aria-label="Zone" value={zoneFilter} onChange={(e) => { setZoneFilter(e.target.value); setPage(1); }} className="form-input h-9 w-auto">
                <option value="all">All zones</option>
                {zones.map((z) => <option key={z} value={z}>{z}</option>)}
              </select>
              {objectTypes.length > 0 && (
                <select aria-label="Object" value={objectFilter} onChange={(e) => { setObjectFilter(e.target.value as typeof objectFilter); setPage(1); }} className="form-input h-9 w-auto capitalize">
                  <option value="all">Any object</option>
                  {objectTypes.map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
              )}
              <select aria-label="Date" value={dateFilter} onChange={(e) => { setDateFilter(e.target.value); setPage(1); }} className="form-input h-9 w-auto">
                <option value="all">Any time</option>
                <option value="24h">Last 24 hours</option>
                <option value="7d">Last 7 days</option>
              </select>
              <select aria-label="Sort" value={sortMode} onChange={(e) => setSortMode(e.target.value as typeof sortMode)} className="form-input h-9 w-auto">
                <option value="newest">Newest first</option>
                <option value="priority">Highest severity</option>
              </select>
              {filtersActive && (
                <button onClick={resetFilters} className="btn btn-ghost h-9 px-2.5">
                  <X className="h-4 w-4" /> Clear
                </button>
              )}
            </div>

            {loading ? (
              <EmptyState title="Loading incidents…" />
            ) : pagedIncidents.length === 0 ? (
              <EmptyState
                title={incidents.length ? 'No incidents match these filters' : 'No incidents yet'}
                hint={incidents.length ? 'Try clearing the filters.' : 'Create one from a detection or with “New incident”.'}
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-line text-left text-xs text-ink-muted">
                      <th className="px-4 py-2.5 font-medium">Incident</th>
                      <th className="px-4 py-2.5 font-medium">Severity</th>
                      <th className="px-4 py-2.5 font-medium">Status</th>
                      <th className="px-4 py-2.5 font-medium hidden lg:table-cell">Zone</th>
                      <th className="px-4 py-2.5 font-medium">Assigned to</th>
                      <th className="px-4 py-2.5 font-medium text-right">Reported</th>
                      <th className="px-4 py-2.5"><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {pagedIncidents.map((incident) => {
                      const closed = incident.status === 'resolved' || incident.status === 'false-alarm';
                      return (
                        <tr key={incident.id} className="group hover:bg-gray-50">
                          <td className="px-4 py-3 max-w-[360px]">
                            <Link to={`/incidents/${incident.id}`} className="font-medium text-ink hover:underline">
                              {incident.title}
                            </Link>
                            <p className="truncate text-xs text-ink-faint">
                              {incident.objectType && <span className="capitalize">{incident.objectType} · </span>}
                              {incident.description}
                            </p>
                          </td>
                          <td className="px-4 py-3"><SeverityBadge severity={incident.severity} /></td>
                          <td className="px-4 py-3"><StatusBadge status={incident.status} /></td>
                          <td className="px-4 py-3 text-ink-muted whitespace-nowrap hidden lg:table-cell">{incident.zone ?? '—'}</td>
                          <td className="px-4 py-3">
                            {closed ? (
                              <span className="text-ink-muted">{incident.assignedOfficer ?? '—'}</span>
                            ) : (
                              <select
                                aria-label={`Assign officer to ${incident.title}`}
                                value={incident.assignedTo ?? ''}
                                onChange={(e) => e.target.value && assignOfficer(incident, e.target.value)}
                                className="h-8 w-40 rounded-md border border-transparent bg-transparent px-2 text-sm text-ink hover:border-line-strong focus:border-army-green-600 focus:outline-none"
                              >
                                <option value="">Unassigned</option>
                                {officers.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                              </select>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right text-ink-muted whitespace-nowrap num">{timeAgo(incident.reportedAt)}</td>
                          <td className="px-4 py-3">
                            <div className="flex justify-end gap-1 opacity-60 group-hover:opacity-100">
                              {!closed && (
                                <button onClick={() => resolve(incident)} className="rounded p-1.5 text-ink-muted hover:bg-black/5 hover:text-ink" title="Mark resolved" aria-label="Mark resolved">
                                  <Check className="h-4 w-4" />
                                </button>
                              )}
                              {hasRole('admin', 'commander') && (
                                <button
                                  onClick={() => { if (confirm(`Delete “${incident.title}”?`)) deleteIncident(incident.id); }}
                                  className="rounded p-1.5 text-ink-muted hover:bg-red-50 hover:text-sev-critical"
                                  title="Delete"
                                  aria-label="Delete incident"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {sortedIncidents.length > 0 && (
              <div className="flex items-center justify-between border-t border-line px-4 py-2.5 text-xs text-ink-muted">
                <span className="num">
                  {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, sortedIncidents.length)} of {sortedIncidents.length}
                </span>
                {totalPages > 1 && (
                  <div className="flex gap-1">
                    <button className="btn btn-secondary h-7 px-2.5 text-xs" disabled={page === 1} onClick={() => setPage((p) => p - 1)}>Previous</button>
                    <button className="btn btn-secondary h-7 px-2.5 text-xs" disabled={page === totalPages} onClick={() => setPage((p) => p + 1)}>Next</button>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      </main>

      <Footer />
    </div>
  );
};

export default IncidentsPage;
