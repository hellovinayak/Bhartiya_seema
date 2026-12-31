/**
 * App shell: fixed left sidebar (navigation, system status, account) and a
 * slim top bar with the page title. Rendered by every page through <Header />.
 * Signed-out pages get a minimal bar instead.
 */
import React, { useEffect, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  Bell, Eye, FileWarning, LayoutDashboard, LogOut, Map as MapIcon, Menu,
  ShieldCheck, Shield, User as UserIcon, Users, X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useAlerts } from '../../contexts/AlertContext';
import { backendUrl } from '../../lib/backend';

const NAV = [
  { to: '/dashboard', label: 'Overview', icon: LayoutDashboard },
  { to: '/surveillance', label: 'Surveillance', icon: Eye },
  { to: '/alerts', label: 'Alerts', icon: Bell, badge: 'alerts' as const },
  { to: '/incidents', label: 'Incidents', icon: FileWarning },
  { to: '/map', label: 'Map', icon: MapIcon },
];

const TITLES: [RegExp, string][] = [
  [/^\/dashboard/, 'Overview'],
  [/^\/surveillance/, 'Surveillance'],
  [/^\/alerts/, 'Alerts'],
  [/^\/incidents\/new/, 'New incident'],
  [/^\/incidents\/.+/, 'Incident'],
  [/^\/incidents/, 'Incidents'],
  [/^\/map/, 'Map'],
  [/^\/profile/, 'Profile'],
  [/^\/admin\/dashboard/, 'Command'],
  [/^\/admin\/users/, 'Users'],
];

const useEngineStatus = () => {
  const [online, setOnline] = useState<boolean | null>(null);
  useEffect(() => {
    let cancelled = false;
    const check = () =>
      fetch(backendUrl('/health'))
        .then((r) => !cancelled && setOnline(r.ok))
        .catch(() => !cancelled && setOnline(false));
    check();
    const id = setInterval(check, 15_000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, []);
  return online;
};

const StatusRow: React.FC<{ label: string; ok: boolean | null; okText: string; badText: string }> = ({
  label, ok, okText, badText,
}) => (
  <div className="flex items-center justify-between text-xs">
    <span className="text-white/50">{label}</span>
    <span className={`inline-flex items-center gap-1.5 ${ok ? 'text-white/80' : ok === null ? 'text-white/40' : 'text-amber-300'}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${ok ? 'bg-emerald-400' : ok === null ? 'bg-white/30' : 'bg-amber-400'}`} />
      {ok === null ? 'Checking' : ok ? okText : badText}
    </span>
  </div>
);

const Sidebar: React.FC<{ onNavigate: () => void }> = ({ onNavigate }) => {
  const { user, logout } = useAuth();
  const { unreadCount, feedStatus, pendingSignups } = useAlerts();
  const engineOnline = useEngineStatus();
  const navigate = useNavigate();

  const items = user?.role === 'admin'
    ? [
      ...NAV,
      { to: '/admin/dashboard', label: 'Command', icon: ShieldCheck },
      { to: '/admin/users', label: 'Users', icon: Users, badge: 'users' as const },
    ]
    : NAV;

  return (
    <div className="flex h-full flex-col bg-army-green-950 text-white">
      <div className="stripe-tricolour" aria-hidden="true" />
      <Link to="/dashboard" onClick={onNavigate} className="flex items-center gap-2.5 px-5 h-14 border-b border-white/10">
        <Shield className="h-5 w-5 text-army-gold" strokeWidth={2.2} aria-hidden="true" />
        <span className="leading-tight">
          <span className="block text-sm font-semibold tracking-wide">Bhartiya Seema</span>
          <span className="block text-[11px] text-white/45">भारतीय सीमा · Border operations</span>
        </span>
      </Link>

      <nav className="flex-1 px-3 py-4 space-y-0.5" aria-label="Main">
        {items.map(({ to, label, icon: Icon, ...rest }) => (
          <NavLink
            key={to}
            to={to}
            onClick={onNavigate}
            className={({ isActive }) =>
              `group relative flex items-center gap-3 rounded-md px-3 h-9 text-sm transition-colors ${
                isActive ? 'bg-white/10 text-white font-medium' : 'text-white/65 hover:bg-white/5 hover:text-white'
              }`
            }
          >
            {({ isActive }) => (
              <>
                {isActive && <span className="absolute left-0 top-2 bottom-2 w-0.5 rounded-full bg-saffron" />}
                <Icon className="h-4 w-4 shrink-0" />
                <span className="flex-1">{label}</span>
                {'badge' in rest && rest.badge === 'alerts' && unreadCount > 0 && (
                  <span className="num rounded bg-sev-critical px-1.5 text-[11px] leading-5 text-white">
                    {unreadCount > 99 ? '99+' : unreadCount}
                  </span>
                )}
                {'badge' in rest && rest.badge === 'users' && pendingSignups > 0 && (
                  <span className="num rounded bg-amber-500 px-1.5 text-[11px] leading-5 text-army-green-950" title="Waiting for approval">
                    {pendingSignups}
                  </span>
                )}
              </>
            )}
          </NavLink>
        ))}
      </nav>

      <div className="px-5 py-4 space-y-2 border-t border-white/10">
        <p className="text-[10px] uppercase tracking-[0.12em] text-white/35">System</p>
        <StatusRow label="AI engine" ok={engineOnline} okText="Online" badText="Offline" />
        <StatusRow
          label="Live feed"
          ok={feedStatus === 'live' ? true : feedStatus === 'connecting' ? null : false}
          okText="Connected"
          badText="Disconnected"
        />
      </div>

      {user && (
        <div className="flex items-center gap-3 px-4 py-3 border-t border-white/10">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/10 text-xs font-semibold">
            {user.name.split(' ').map((p) => p[0]).slice(0, 2).join('').toUpperCase()}
          </span>
          <Link to="/profile" onClick={onNavigate} className="min-w-0 flex-1 leading-tight">
            <span className="block truncate text-sm">{user.name}</span>
            <span className="block truncate text-[11px] text-white/45">{user.rank} · {user.unit}</span>
          </Link>
          <button
            onClick={() => logout().then(() => navigate('/login'))}
            className="rounded p-1.5 text-white/50 hover:bg-white/10 hover:text-white"
            title="Log out"
            aria-label="Log out"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  );
};

const Header: React.FC = () => {
  const { user } = useAuth();
  const { unreadCount } = useAlerts();
  const location = useLocation();
  const [drawerOpen, setDrawerOpen] = useState(false);

  const title = TITLES.find(([re]) => re.test(location.pathname))?.[1] ?? '';

  // Reserve space for the fixed sidebar while it is shown
  useEffect(() => {
    if (!user) return;
    document.body.classList.add('with-sidebar');
    return () => document.body.classList.remove('with-sidebar');
  }, [user]);

  useEffect(() => setDrawerOpen(false), [location.pathname]);

  if (!user) {
    return (
      <header className="bg-army-green-950 text-white">
        <div className="stripe-tricolour" aria-hidden="true" />
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4">
          <Link to="/login" className="flex items-center gap-2.5">
            <Shield className="h-5 w-5 text-army-gold" strokeWidth={2.2} aria-hidden="true" />
            <span className="text-sm font-semibold tracking-wide">Bhartiya Seema</span>
          </Link>
        </div>
      </header>
    );
  }

  return (
    <>
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[var(--sidebar-w)] lg:block">
        <Sidebar onNavigate={() => undefined} />
      </aside>

      {/* Mobile drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true">
          <button className="absolute inset-0 bg-black/40" aria-label="Close menu" onClick={() => setDrawerOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-[var(--sidebar-w)] shadow-xl">
            <Sidebar onNavigate={() => setDrawerOpen(false)} />
          </aside>
        </div>
      )}

      {/* Top bar */}
      <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-line bg-white/90 px-4 backdrop-blur lg:px-6">
        <button
          className="rounded-md p-1.5 text-ink-muted hover:bg-black/5 lg:hidden"
          onClick={() => setDrawerOpen(true)}
          aria-label="Open menu"
        >
          {drawerOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
        <h1 className="text-[15px] font-semibold">{title}</h1>
        <div className="ml-auto flex items-center gap-1">
          <span className="hidden sm:block mr-3 text-xs text-ink-faint num">
            {new Date().toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short' })}
          </span>
          <Link to="/alerts" className="relative rounded-md p-2 text-ink-muted hover:bg-black/5 hover:text-ink" aria-label={`Alerts (${unreadCount} unread)`}>
            <Bell className="h-[18px] w-[18px]" />
            {unreadCount > 0 && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-sev-critical ring-2 ring-white" />}
          </Link>
          <Link to="/profile" className="rounded-md p-2 text-ink-muted hover:bg-black/5 hover:text-ink" aria-label="Profile">
            <UserIcon className="h-[18px] w-[18px]" />
          </Link>
        </div>
      </header>
    </>
  );
};

export default Header;
