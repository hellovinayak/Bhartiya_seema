const configuredBackendUrl = import.meta.env.VITE_BACKEND_URL?.trim();

const localBackendUrl =
  typeof window === 'undefined'
    ? 'http://localhost:8000'
    : `${window.location.protocol}//${window.location.hostname}:8000`;

export const BACKEND_URL = (configuredBackendUrl || localBackendUrl).replace(/\/$/, '');

export const backendUrl = (path = '') => {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${BACKEND_URL}${normalizedPath}`;
};

/** One session token for officers and the admin, kept until logout/expiry. */
export const SESSION_TOKEN_KEY = 'bs_session_token';

export const getSessionToken = () => {
  try {
    return localStorage.getItem(SESSION_TOKEN_KEY);
  } catch {
    return null;
  }
};

export const setSessionToken = (token: string | null) => {
  try {
    if (token) localStorage.setItem(SESSION_TOKEN_KEY, token);
    else localStorage.removeItem(SESSION_TOKEN_KEY);
  } catch {
    /* storage unavailable: session lasts for this page only */
  }
};

export const authHeaders = (): Record<string, string> => {
  const token = getSessionToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
};

/** fetch() against the backend with the session token attached. */
export const apiFetch = (path: string, init: RequestInit = {}) =>
  fetch(backendUrl(path), {
    ...init,
    headers: { ...authHeaders(), ...(init.headers as Record<string, string> | undefined) },
  });

/** URL for things the browser loads itself (<img>, WebSocket): token as ?token=. */
export const withToken = (url: string) => {
  const token = getSessionToken();
  if (!token) return url;
  return `${url}${url.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`;
};

/** Captured-frame image URL from a backend path like /frames/x.jpg */
export const frameSrc = (framePath: string) => withToken(backendUrl(framePath));

/** WebSocket URL for the backend's live detection/alert feed. */
export const backendWsUrl = () => withToken(`${BACKEND_URL.replace(/^http/, 'ws')}/ws`);
