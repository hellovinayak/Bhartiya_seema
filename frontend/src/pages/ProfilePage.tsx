import React, { useState } from 'react';
import { Navigate } from 'react-router-dom';
import { Check, LocateFixed } from 'lucide-react';
import Header from '../components/layout/Header';
import Footer from '../components/layout/Footer';
import { useAuth } from '../contexts/AuthContext';
import { changePassword } from '../services/authService';
import { PageHeader, timeAgo } from '../components/ui';
import type { User } from '../types';

const RANKS = ['Lieutenant', 'Captain', 'Major', 'Lieutenant Colonel', 'Colonel', 'Brigadier', 'Major General', 'Lieutenant General'];

const ProfilePage: React.FC = () => {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  return (
    <div className="min-h-screen flex flex-col">
      <Header />
      <main className="flex-grow px-4 py-6 lg:px-6">
        <div className="mx-auto max-w-[960px]">
          <PageHeader title="Profile" subtitle={user.email} />
          {user.role === 'admin' ? <AdminNote /> : (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
              <div className="lg:col-span-2"><DetailsForm user={user} /></div>
              <div className="space-y-6">
                <AccountPanel user={user} />
                <PasswordForm />
              </div>
            </div>
          )}
        </div>
      </main>
      <Footer />
    </div>
  );
};

const AdminNote: React.FC = () => (
  <section className="panel p-5 text-sm text-ink-muted">
    The admin account is set in the server’s <code className="font-mono text-ink">.env</code> file.
    To change its password, run <code className="font-mono text-ink">python backend/hash_password.py</code> and
    update <code className="font-mono text-ink">ADMIN_PASSWORD_HASH</code>.
  </section>
);

const DetailsForm: React.FC<{ user: User }> = ({ user }) => {
  const { updateProfile } = useAuth();
  const [form, setForm] = useState({
    name: user.name,
    rank: user.rank,
    unit: user.unit,
    lat: String(user.location.lat),
    lng: String(user.location.lng),
  });
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);

  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setForm((f) => ({ ...f, [key]: e.target.value }));
    setSaved(false);
  };

  const useMyLocation = () => {
    if (!navigator.geolocation) return setError('This browser cannot read your location.');
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setForm((f) => ({ ...f, lat: pos.coords.latitude.toFixed(6), lng: pos.coords.longitude.toFixed(6) }));
        setLocating(false);
        setSaved(false);
      },
      () => {
        setError('Location permission was denied.');
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const lat = Number(form.lat);
    const lng = Number(form.lng);
    if (!form.name.trim() || !form.unit.trim()) return setError('Name and unit are required.');
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      return setError('Enter a valid latitude and longitude.');
    }
    setSaving(true);
    setError(null);
    try {
      await updateProfile({ name: form.name.trim(), rank: form.rank, unit: form.unit.trim(), lat, lng });
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="panel">
      <div className="panel-header"><h2 className="panel-title">Details</h2></div>
      <div className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-2">
        <label className="sm:col-span-2">
          <span className="form-label">Full name</span>
          <input className="form-input" value={form.name} onChange={set('name')} autoComplete="name" />
        </label>
        <label>
          <span className="form-label">Rank</span>
          <select className="form-input" value={form.rank} onChange={set('rank')}>
            {!RANKS.includes(form.rank) && <option value={form.rank}>{form.rank}</option>}
            {RANKS.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
        </label>
        <label>
          <span className="form-label">Unit</span>
          <input className="form-input" value={form.unit} onChange={set('unit')} />
        </label>
        <div className="sm:col-span-2">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="form-label mb-0">Base position</span>
            <button type="button" onClick={useMyLocation} disabled={locating} className="btn btn-ghost h-7 px-2 text-xs">
              <LocateFixed className="h-3.5 w-3.5" /> {locating ? 'Locating…' : 'Use my location'}
            </button>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <input className="form-input num" value={form.lat} onChange={set('lat')} aria-label="Latitude" inputMode="decimal" />
            <input className="form-input num" value={form.lng} onChange={set('lng')} aria-label="Longitude" inputMode="decimal" />
          </div>
          <p className="mt-1.5 text-xs text-ink-faint">Shown on the map and used to suggest the nearest officer for an incident.</p>
        </div>
      </div>
      <div className="flex items-center justify-end gap-3 border-t border-line px-5 py-3">
        {error && <span className="mr-auto text-sm text-sev-critical">{error}</span>}
        {saved && <span className="inline-flex items-center gap-1 text-sm text-green-700"><Check className="h-4 w-4" /> Saved</span>}
        <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</button>
      </div>
    </form>
  );
};

const AccountPanel: React.FC<{ user: User }> = ({ user }) => (
  <section className="panel">
    <div className="panel-header"><h2 className="panel-title">Account</h2></div>
    <dl className="divide-y divide-line px-5 text-sm">
      <div className="flex justify-between py-2.5"><dt className="text-ink-muted">Role</dt><dd className="capitalize">{user.role}</dd></div>
      <div className="flex justify-between py-2.5"><dt className="text-ink-muted">Email</dt><dd className="truncate pl-4">{user.email}</dd></div>
      <div className="flex justify-between py-2.5"><dt className="text-ink-muted">Last active</dt><dd>{user.lastSeen ? timeAgo(user.lastSeen) : '—'}</dd></div>
    </dl>
  </section>
);

const PasswordForm: React.FC = () => {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (next.length < 8) return setMessage({ ok: false, text: 'Use at least 8 characters.' });
    if (next !== confirm) return setMessage({ ok: false, text: 'New passwords do not match.' });
    setBusy(true);
    setMessage(null);
    try {
      await changePassword(current, next);
      setCurrent('');
      setNext('');
      setConfirm('');
      setMessage({ ok: true, text: 'Password changed. Other devices were signed out.' });
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : 'Could not change password' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="panel">
      <div className="panel-header"><h2 className="panel-title">Change password</h2></div>
      <div className="space-y-3 p-5">
        <input type="password" className="form-input" placeholder="Current password" autoComplete="current-password"
          value={current} onChange={(e) => setCurrent(e.target.value)} aria-label="Current password" required />
        <input type="password" className="form-input" placeholder="New password" autoComplete="new-password"
          value={next} onChange={(e) => setNext(e.target.value)} aria-label="New password" required />
        <input type="password" className="form-input" placeholder="Repeat new password" autoComplete="new-password"
          value={confirm} onChange={(e) => setConfirm(e.target.value)} aria-label="Repeat new password" required />
        {message && <p className={`text-sm ${message.ok ? 'text-green-700' : 'text-sev-critical'}`}>{message.text}</p>}
        <button type="submit" className="btn btn-secondary w-full" disabled={busy}>{busy ? 'Changing…' : 'Change password'}</button>
      </div>
    </form>
  );
};

export default ProfilePage;
