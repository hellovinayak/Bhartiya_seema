/**
 * Authentication against the Bhartiya Seema backend.
 *
 * Officers sign in with email + password; the admin signs in with the admin
 * username. The backend returns a session token which is kept in
 * localStorage, so the user stays signed in across reloads and new tabs until
 * they log out or the session expires.
 */
import { User } from '../types';
import { apiFetch, getSessionToken, setSessionToken } from '../lib/backend';

interface AuthResponse {
  token: string;
  role: User['role'];
  user: User;
}

const errorMessage = async (response: Response, fallback: string) => {
  const data = await response.json().catch(() => ({}));
  if (typeof data.detail === 'string') return data.detail;
  if (Array.isArray(data.detail) && data.detail[0]?.msg) {
    // FastAPI validation error, e.g. password too short
    const field = data.detail[0].loc?.slice(-1)[0];
    return field ? `${field}: ${data.detail[0].msg}` : data.detail[0].msg;
  }
  return fallback;
};

const request = async (path: string, body: unknown, fallback: string): Promise<User> => {
  let response: Response;
  try {
    response = await apiFetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error('Cannot reach the command server. Make sure the backend is running.');
  }
  if (!response.ok) throw new Error(await errorMessage(response, fallback));
  const data: AuthResponse = await response.json();
  setSessionToken(data.token);
  return data.user;
};

/** Restore the signed-in user from a saved session token, if still valid. */
export const restoreSession = async (): Promise<User | null> => {
  if (!getSessionToken()) return null;
  try {
    const response = await apiFetch('/auth/me');
    if (response.status === 401) {
      setSessionToken(null);
      return null;
    }
    if (!response.ok) return null;
    const data = await response.json();
    return data.user as User;
  } catch {
    // Backend unreachable: keep the token and try again next load.
    return null;
  }
};

/** Officer email, or the admin username. */
export const loginUser = (identifier: string, password: string) =>
  request('/auth/login', { email: identifier.trim(), password }, 'Invalid email or password');

export type SignupResult = { user: User } | { pending: true; message: string };

/** Create an officer account. New accounts usually wait for admin approval. */
export const signupUser = async (userData: Partial<User>, password: string): Promise<SignupResult> => {
  const response = await apiFetch('/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: userData.name,
      email: userData.email,
      password,
      rank: userData.rank || 'Lieutenant',
      unit: userData.unit || 'Unassigned',
      lat: userData.location?.lat,
      lng: userData.location?.lng,
    }),
  });
  if (!response.ok) throw new Error(await errorMessage(response, 'Unable to create officer account'));
  const data = await response.json();
  if (data.status === 'pending') return { pending: true, message: data.message };
  setSessionToken(data.token);
  return { user: data.user as User };
};

export interface ProfileChanges {
  name?: string;
  rank?: string;
  unit?: string;
  lat?: number;
  lng?: number;
}

/** Save the signed-in officer's own profile. */
export const updateProfile = async (changes: ProfileChanges): Promise<User> => {
  const response = await apiFetch('/auth/me', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(changes),
  });
  if (!response.ok) throw new Error(await errorMessage(response, 'Could not save your profile'));
  return (await response.json()).user as User;
};

/** Change the signed-in officer's password. */
export const changePassword = async (currentPassword: string, newPassword: string) => {
  const response = await apiFetch('/auth/password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
  });
  if (!response.ok) throw new Error(await errorMessage(response, 'Could not change password'));
};

export const logoutUser = async () => {
  try {
    await apiFetch('/auth/logout', { method: 'POST' });
  } catch {
    /* offline: the token is still forgotten locally */
  }
  setSessionToken(null);
};
