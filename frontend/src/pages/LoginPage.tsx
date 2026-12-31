import React, { useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { AlertCircle, MapPin } from 'lucide-react';
import Header from '../components/layout/Header';
import Footer from '../components/layout/Footer';
import { useAuth } from '../contexts/AuthContext';

const AuthPage: React.FC = () => {
  const { isAuthenticated, user, login, signup, error, clearError } = useAuth();
  const location = useLocation();
  const [submitting, setSubmitting] = useState(false);
  const [isLogin, setIsLogin] = useState(true);
  const [animating, setAnimating] = useState(false);

  // Login state
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);

  // Signup state
  const [signupData, setSignupData] = useState({
    name: '', email: '', password: '', confirmPassword: '', rank: '', unit: '',
  });
  const [signupErrors, setSignupErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);

  if (isAuthenticated) {
    if (user?.role === 'admin') return <Navigate to="/admin/dashboard" replace />;
    const from = (location.state as { from?: { pathname?: string } } | null)?.from?.pathname;
    return <Navigate to={from && from !== '/login' ? from : '/dashboard'} replace />;
  }

  const switchMode = () => {
    setAnimating(true);
    setTimeout(() => {
      setIsLogin(prev => !prev);
      clearError();
      setAnimating(false);
    }, 300);
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    await login(loginEmail, loginPassword);
    setSubmitting(false);
  };

  const handleSignupChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    setSignupData(prev => ({ ...prev, [name]: value }));
    if (signupErrors[name]) setSignupErrors(prev => { const n = { ...prev }; delete n[name]; return n; });
  };

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    const errors: Record<string, string> = {};
    if (!signupData.name.trim()) errors.name = 'Name is required';
    if (!signupData.email.trim()) errors.email = 'Email is required';
    if (!signupData.email.includes('@')) errors.email = 'Enter a valid email address';
    if (signupData.password.length < 8) errors.password = 'Use at least 8 characters';
    if (signupData.password !== signupData.confirmPassword) errors.confirmPassword = 'Passwords do not match';
    if (!signupData.rank.trim()) errors.rank = 'Rank is required';
    if (!signupData.unit.trim()) errors.unit = 'Unit is required';
    if (Object.keys(errors).length > 0) { setSignupErrors(errors); return; }
    setSubmitting(true);
    const result = await signup({ name: signupData.name, email: signupData.email, rank: signupData.rank, unit: signupData.unit, location: { lat: 32.7177, lng: 74.8573 } }, signupData.password);
    setSubmitting(false);
    if (result === 'pending') {
      setNotice(`Account created for ${signupData.email}. An admin needs to approve it — you can sign in once that’s done.`);
      setLoginEmail(signupData.email);
      setSignupData((d) => ({ ...d, password: '', confirmPassword: '' }));
      switchMode();
    }
  };

  return (
    <div className="min-h-screen flex flex-col">
      <Header />
      <main className="flex-grow grid lg:grid-cols-2">
        {/* Photo side */}
        <div
          className="relative hidden bg-cover bg-center lg:block"
          style={{ backgroundImage: "url('/custom-army.jpg')" }}
          aria-hidden="true"
        >
          <div className="absolute inset-0 bg-gradient-to-t from-army-green-950/90 via-army-green-950/40 to-army-green-950/20" />
          <div className="absolute bottom-0 left-0 right-0 p-10 text-white">
            <p className="text-sm text-white/70" lang="hi">भारतीय सीमा</p>
            <p className="mt-1 max-w-md text-2xl font-semibold leading-snug">
              Camera detections, alerts and incident response for border posts.
            </p>
          </div>
        </div>

        {/* Form side */}
        <div className="flex items-center justify-center px-4 py-12">
          <div className="w-full max-w-sm">
            <h1 className="text-2xl font-semibold">{isLogin ? 'Sign in' : 'Create an officer account'}</h1>
            <p className="mt-1 text-sm text-ink-muted">
              {isLogin ? 'Use your email, or the admin username.' : 'Your account is stored on this unit’s server.'}
            </p>

            <div className="mt-6 flex gap-5 border-b border-line" role="tablist">
              {[['Sign in', true], ['Sign up', false]].map(([label, mode]) => (
                <button
                  key={label as string}
                  role="tab"
                  aria-selected={isLogin === mode}
                  onClick={() => isLogin !== mode && switchMode()}
                  className={`relative -mb-px h-10 text-sm ${isLogin === mode ? 'font-medium text-ink' : 'text-ink-muted hover:text-ink'}`}
                >
                  {label}
                  {isLogin === mode && <span className="absolute inset-x-0 bottom-0 h-0.5 bg-army-green-800" />}
                </button>
              ))}
            </div>

            <div className="pt-6" style={{ opacity: animating ? 0 : 1, transition: 'opacity 150ms' }}>
              {notice && !error && (
                <div role="status" className="mb-4 rounded-md border border-army-green-200 bg-army-green-50 p-3 text-sm text-army-green-900">
                  {notice}
                </div>
              )}
              {error && (
                <div className="flex items-start bg-red-50 border border-red-200 text-red-800 p-3 rounded-md mb-4 text-sm">
                  <AlertCircle className="h-4 w-4 mr-2 flex-shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              {isLogin ? (
                /* ── LOGIN FORM ── */
                <form onSubmit={handleLogin} className="space-y-4">
                  <div>
                    <label htmlFor="login-id" className="form-label">Email or admin username</label>
                    <input id="login-id" type="text" autoComplete="username" autoCapitalize="none" spellCheck={false} className="form-input" placeholder="you@unit.in" value={loginEmail} onChange={e => setLoginEmail(e.target.value)} required />
                  </div>
                  <div>
                    <label className="form-label">Password</label>
                    <div className="relative">
                      <input type={showLoginPassword ? 'text' : 'password'} autoComplete="current-password" aria-label="Password" className="form-input pr-10" placeholder="••••••••" value={loginPassword} onChange={e => setLoginPassword(e.target.value)} required />
                      <button type="button" className="absolute inset-y-0 right-0 pr-3 flex items-center text-gray-500" onClick={() => setShowLoginPassword(p => !p)}>
                        <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d={showLoginPassword ? "M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21" : "M15 12a3 3 0 11-6 0 3 3 0 016 0z M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"} /></svg>
                      </button>
                    </div>
                  </div>
                                    <button type="submit" className="btn btn-primary h-10 w-full" disabled={submitting}>
                    {submitting ? 'Signing in…' : 'Sign in'}
                  </button>
                                  </form>
              ) : (
                /* ── SIGNUP FORM ── */
                <form onSubmit={handleSignup} className="space-y-4">
                  <div>
                    <label className="form-label">Full Name</label>
                    <input type="text" name="name" className="form-input" placeholder="Maj. Vikram Singh" value={signupData.name} onChange={handleSignupChange} />
                    {signupErrors.name && <p className="text-sev-critical text-xs mt-1">{signupErrors.name}</p>}
                  </div>
                  <div>
                    <label className="form-label">Email</label>
                    <input type="email" name="email" className="form-input" placeholder="your.email@example.com" value={signupData.email} onChange={handleSignupChange} />
                    {signupErrors.email && <p className="text-sev-critical text-xs mt-1">{signupErrors.email}</p>}
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="form-label">Rank</label>
                      <select name="rank" className="form-input" value={signupData.rank} onChange={handleSignupChange}>
                        <option value="">Select Rank</option>
                        {['Lieutenant','Captain','Major','Lieutenant Colonel','Colonel','Brigadier','Major General','Lieutenant General'].map(r => <option key={r} value={r}>{r}</option>)}
                      </select>
                      {signupErrors.rank && <p className="text-sev-critical text-xs mt-1">{signupErrors.rank}</p>}
                    </div>
                    <div>
                      <label className="form-label">Unit</label>
                      <input type="text" name="unit" className="form-input" placeholder="7th Infantry" value={signupData.unit} onChange={handleSignupChange} />
                      {signupErrors.unit && <p className="text-sev-critical text-xs mt-1">{signupErrors.unit}</p>}
                    </div>
                  </div>
                  <div>
                    <label className="form-label">Password</label>
                    <input type="password" name="password" autoComplete="new-password" className="form-input" placeholder="••••••••" value={signupData.password} onChange={handleSignupChange} />
                    {signupErrors.password && <p className="text-sev-critical text-xs mt-1">{signupErrors.password}</p>}
                  </div>
                  <div>
                    <label className="form-label">Confirm Password</label>
                    <input type="password" name="confirmPassword" autoComplete="new-password" className="form-input" placeholder="••••••••" value={signupData.confirmPassword} onChange={handleSignupChange} />
                    {signupErrors.confirmPassword && <p className="text-sev-critical text-xs mt-1">{signupErrors.confirmPassword}</p>}
                  </div>
                  <p className="text-xs text-gray-500 flex items-center"><MapPin className="h-3 w-3 mr-1" /> An admin approves new accounts before first sign-in.</p>
                  <button type="submit" className="btn btn-primary h-10 w-full" disabled={submitting}>
                    {submitting ? 'Creating account…' : 'Create account'}
                  </button>
                </form>
              )}

              <p className="mt-6 text-xs text-ink-faint">
                {isLogin ? 'You stay signed in on this device until you log out. Forgot your password? Ask your unit admin.' : 'Passwords must be at least 8 characters.'}
              </p>
            </div>
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
};

export default AuthPage;
