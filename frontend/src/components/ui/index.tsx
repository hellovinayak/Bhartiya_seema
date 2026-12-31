/**
 * Small shared UI pieces used across pages, so badges, panels and numbers
 * look the same everywhere.
 */
import React from 'react';
import { Link } from 'react-router-dom';
import { formatDistanceToNowStrict } from 'date-fns';
import { BorderIncident } from '../../types';

type Severity = BorderIncident['severity'];

const SEVERITY: Record<Severity, { label: string; cls: string; dot: string }> = {
  critical: { label: 'Critical', cls: 'bg-red-50 text-sev-critical border-red-200', dot: 'bg-sev-critical' },
  high: { label: 'High', cls: 'bg-orange-50 text-sev-high border-orange-200', dot: 'bg-sev-high' },
  medium: { label: 'Medium', cls: 'bg-amber-50 text-sev-medium border-amber-200', dot: 'bg-amber-500' },
  low: { label: 'Low', cls: 'bg-army-green-50 text-sev-low border-army-green-200', dot: 'bg-army-green-600' },
};

export const severityOf = (value?: string): Severity =>
  (value && value in SEVERITY ? value : 'medium') as Severity;

export const SeverityBadge: React.FC<{ severity?: string }> = ({ severity }) => {
  const s = SEVERITY[severityOf(severity)];
  return <span className={`badge ${s.cls}`}>{s.label}</span>;
};

export const SeverityDot: React.FC<{ severity?: string; className?: string }> = ({ severity, className = '' }) => (
  <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${SEVERITY[severityOf(severity)].dot} ${className}`} aria-hidden="true" />
);

const STATUS: Record<BorderIncident['status'], { label: string; cls: string }> = {
  reported: { label: 'New', cls: 'bg-blue-50 text-blue-700 border-blue-200' },
  investigating: { label: 'Investigating', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  'under-review': { label: 'Under review', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  'officer-assigned': { label: 'Assigned', cls: 'bg-violet-50 text-violet-700 border-violet-200' },
  'patrol-dispatched': { label: 'Patrol out', cls: 'bg-violet-50 text-violet-700 border-violet-200' },
  resolved: { label: 'Resolved', cls: 'bg-gray-50 text-ink-muted border-line' },
  'false-alarm': { label: 'False alarm', cls: 'bg-gray-50 text-ink-faint border-line' },
};

export const StatusBadge: React.FC<{ status: BorderIncident['status'] }> = ({ status }) => {
  const s = STATUS[status] ?? STATUS.reported;
  return <span className={`badge ${s.cls}`}>{s.label}</span>;
};

export const timeAgo = (value?: string) => {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return `${formatDistanceToNowStrict(date)} ago`;
};

export const Panel: React.FC<{
  title: string;
  action?: { label: string; to: string };
  extra?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}> = ({ title, action, extra, className = '', children }) => (
  <section className={`panel overflow-hidden ${className}`}>
    <div className="panel-header">
      <h2 className="panel-title">{title}</h2>
      <div className="flex items-center gap-3">
        {extra}
        {action && <Link to={action.to} className="panel-link">{action.label}</Link>}
      </div>
    </div>
    {children}
  </section>
);

export const EmptyState: React.FC<{ title: string; hint?: string }> = ({ title, hint }) => (
  <div className="px-4 py-10 text-center">
    <p className="text-sm font-medium text-ink-muted">{title}</p>
    {hint && <p className="mt-1 text-xs text-ink-faint">{hint}</p>}
  </div>
);

export const PageHeader: React.FC<{ title: string; subtitle?: React.ReactNode; actions?: React.ReactNode }> = ({
  title, subtitle, actions,
}) => (
  <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
    <div>
      <h1 className="text-2xl font-semibold">{title}</h1>
      {subtitle && <p className="mt-1 text-sm text-ink-muted">{subtitle}</p>}
    </div>
    {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
  </div>
);
