import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Copy, KeyRound, Search } from 'lucide-react';
import Header from '../components/layout/Header';
import Footer from '../components/layout/Footer';
import { useAlerts } from '../contexts/AlertContext';
import { apiFetch } from '../lib/backend';
import { EmptyState, PageHeader, timeAgo } from '../components/ui';

interface AccountRow {
  id: string;
  name: string;
  email: string;
  rank: string;
  unit: string;
  role: 'officer' | 'commander';
  status: 'pending' | 'active' | 'disabled';
  online: boolean;
  lastSeen: string;
  createdAt: string;
}

type Filter = 'all' | 'pending' | 'active' | 'disabled';

const STATUS_BADGE: Record<AccountRow['status'], string> = {
  pending: 'bg-amber-50 text-amber-800 border-amber-200',
  active: 'bg-green-50 text-green-800 border-green-200',
  disabled: 'bg-gray-50 text-ink-faint border-line',
};

const AdminUsersPage: React.FC = () => {
  const { refreshPendingSignups } = useAlerts();
  const [users, setUsers] = useState<AccountRow[]>([]);
  const [approvalOn, setApprovalOn] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [tempPassword, setTempPassword] = useState<{ name: string; email: string; password: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await apiFetch('/admin/users');
      if (!response.ok) throw new Error(`Could not load accounts (${response.status})`);
      const data = await response.json();
      setUsers(data.users);
      setApprovalOn(data.signup_approval);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load accounts');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const id = setInterval(load, 20_000);
    return () => clearInterval(id);
  }, [load]);

  const counts = useMemo(() => ({
    all: users.length,
    pending: users.filter((u) => u.status === 'pending').length,
    active: users.filter((u) => u.status === 'active').length,
    disabled: users.filter((u) => u.status === 'disabled').length,
  }), [users]);

  // Show the approval queue first when there is one
  useEffect(() => {
    if (counts.pending > 0 && filter === 'all') setFilter('pending');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [counts.pending > 0]);

  const visible = users.filter((u) =>
    (filter === 'all' || u.status === filter) &&
    (!query || `${u.name} ${u.email} ${u.unit} ${u.rank}`.toLowerCase().includes(query.toLowerCase())));

  const patch = async (user: AccountRow, body: Partial<Pick<AccountRow, 'status' | 'role'>>) => {
    setBusy(user.id);
    try {
      const response = await apiFetch(`/admin/users/${user.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || 'Update failed');
      setUsers((prev) => prev.map((u) => (u.id === user.id ? data.user : u)));
      refreshPendingSignups();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Update failed');
    } finally {
      setBusy(null);
    }
  };

  const resetPassword = async (user: AccountRow) => {
    if (!confirm(`Reset the password for ${user.name}? They will be signed out everywhere.`)) return;
    setBusy(user.id);
    try {
      const response = await apiFetch(`/admin/users/${user.id}/reset-password`, { method: 'POST' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || 'Reset failed');
      setCopied(false);
      setTempPassword({ name: user.name, email: user.email, password: data.temporary_password });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reset failed');
    } finally {
      setBusy(null);
    }
  };

  const tab = (value: Filter, label: string) => (
    <button
      key={value}
      onClick={() => setFilter(value)}
      className={`relative h-12 px-1 text-sm ${filter === value ? 'font-medium text-ink' : 'text-ink-muted hover:text-ink'}`}
    >
      {label} <span className={`num text-xs ${value === 'pending' && counts.pending ? 'text-amber-700' : 'text-ink-faint'}`}>{counts[value]}</span>
      {filter === value && <span className="absolute inset-x-0 bottom-0 h-0.5 bg-army-green-800" />}
    </button>
  );

  return (
    <div className="min-h-screen flex flex-col">
      <Header />

      <main className="flex-grow px-4 py-6 lg:px-6">
        <div className="mx-auto max-w-[1200px]">
          <PageHeader
            title="Users"
            subtitle={approvalOn
              ? 'New sign-ups wait here until you approve them.'
              : 'Sign-up approval is off (SIGNUP_APPROVAL=false): new accounts can sign in straight away.'}
          />

          {error && (
            <div role="alert" className="alert alert-danger flex items-center justify-between text-sm">
              <span>{error}</span>
              <button onClick={() => setError(null)} className="font-medium underline">Dismiss</button>
            </div>
          )}

          {tempPassword && (
            <div className="mb-4 rounded-lg border border-army-green-200 bg-army-green-50 p-4 text-sm">
              <p className="text-ink">
                Temporary password for <strong>{tempPassword.name}</strong> ({tempPassword.email}). Share it with them
                securely; they can change it from their profile. It won’t be shown again.
              </p>
              <div className="mt-3 flex items-center gap-2">
                <code className="rounded border border-line bg-white px-3 py-1.5 font-mono text-base tracking-wide">{tempPassword.password}</code>
                <button
                  className="btn btn-secondary h-8"
                  onClick={() => navigator.clipboard?.writeText(tempPassword.password).then(() => setCopied(true))}
                >
                  {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />} {copied ? 'Copied' : 'Copy'}
                </button>
                <button className="btn btn-ghost h-8" onClick={() => setTempPassword(null)}>Done</button>
              </div>
            </div>
          )}

          <section className="panel">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4">
              <div className="flex gap-5">
                {tab('pending', 'Waiting')}
                {tab('active', 'Active')}
                {tab('disabled', 'Disabled')}
                {tab('all', 'All')}
              </div>
              <div className="relative w-full py-2 sm:w-64">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search name, email, unit…"
                  className="form-input h-9 pl-9"
                  aria-label="Search users"
                />
              </div>
            </div>

            {loading ? (
              <EmptyState title="Loading accounts…" />
            ) : visible.length === 0 ? (
              <EmptyState
                title={filter === 'pending' ? 'No one is waiting for approval' : 'No accounts here'}
                hint={filter === 'pending' ? 'New sign-ups will show up here.' : undefined}
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-line text-left text-xs text-ink-muted">
                      <th className="px-4 py-2.5 font-medium">Name</th>
                      <th className="px-4 py-2.5 font-medium">Rank · Unit</th>
                      <th className="px-4 py-2.5 font-medium">Role</th>
                      <th className="px-4 py-2.5 font-medium">Status</th>
                      <th className="px-4 py-2.5 font-medium">Last active</th>
                      <th className="px-4 py-2.5"><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {visible.map((u) => (
                      <tr key={u.id} className="hover:bg-gray-50">
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            <span
                              className={`h-2 w-2 shrink-0 rounded-full ${u.online ? 'bg-emerald-500' : 'bg-line-strong'}`}
                              title={u.online ? 'Online' : 'Offline'}
                            />
                            <span className="font-medium text-ink">{u.name}</span>
                          </div>
                          <span className="ml-4 text-xs text-ink-faint">{u.email}</span>
                        </td>
                        <td className="px-4 py-3 text-ink-muted">{u.rank} · {u.unit}</td>
                        <td className="px-4 py-3">
                          {u.status === 'pending' ? (
                            <span className="text-ink-muted capitalize">{u.role}</span>
                          ) : (
                            <select
                              aria-label={`Role for ${u.name}`}
                              value={u.role}
                              disabled={busy === u.id}
                              onChange={(e) => patch(u, { role: e.target.value as AccountRow['role'] })}
                              className="h-8 rounded-md border border-transparent bg-transparent px-1.5 text-sm hover:border-line-strong focus:border-army-green-600 focus:outline-none"
                            >
                              <option value="officer">Officer</option>
                              <option value="commander">Commander</option>
                            </select>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <span className={`badge capitalize ${STATUS_BADGE[u.status]}`}>
                            {u.status === 'pending' ? 'Waiting' : u.status}
                          </span>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap text-ink-muted">
                          {u.status === 'pending' ? <>Signed up {timeAgo(u.createdAt)}</> : u.online ? 'Now' : timeAgo(u.lastSeen)}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex justify-end gap-2">
                            {u.status === 'pending' && (
                              <>
                                <button disabled={busy === u.id} onClick={() => patch(u, { status: 'active' })} className="btn btn-primary h-8 text-xs">
                                  Approve
                                </button>
                                <button disabled={busy === u.id} onClick={() => patch(u, { status: 'disabled' })} className="btn btn-secondary h-8 text-xs">
                                  Reject
                                </button>
                              </>
                            )}
                            {u.status === 'active' && (
                              <>
                                <button
                                  disabled={busy === u.id}
                                  onClick={() => resetPassword(u)}
                                  className="btn btn-ghost h-8 px-2 text-xs"
                                  title="Reset password"
                                >
                                  <KeyRound className="h-4 w-4" /> Reset password
                                </button>
                                <button
                                  disabled={busy === u.id}
                                  onClick={() => confirm(`Disable ${u.name}? They will be signed out immediately.`) && patch(u, { status: 'disabled' })}
                                  className="btn btn-secondary h-8 text-xs"
                                >
                                  Disable
                                </button>
                              </>
                            )}
                            {u.status === 'disabled' && (
                              <button disabled={busy === u.id} onClick={() => patch(u, { status: 'active' })} className="btn btn-secondary h-8 text-xs">
                                Enable
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          <p className="mt-3 text-xs text-ink-faint">
            Commanders can delete incidents. Disabled accounts are signed out at once and cannot sign in.
          </p>
        </div>
      </main>

      <Footer />
    </div>
  );
};

export default AdminUsersPage;
