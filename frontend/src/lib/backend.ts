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

export const ADMIN_TOKEN_KEY = 'adminToken';

export const getAdminToken = () => {
  try {
    return sessionStorage.getItem(ADMIN_TOKEN_KEY);
  } catch {
    return null;
  }
};

export const adminAuthHeaders = (): Record<string, string> => {
  const token = getAdminToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
};

/** WebSocket URL for the backend's live detection/alert feed. */
export const backendWsUrl = () => `${BACKEND_URL.replace(/^http/, 'ws')}/ws`;
