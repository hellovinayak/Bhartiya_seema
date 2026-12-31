/**
 * Shared operational data from the backend: incidents, activity log and
 * officer positions. Live changes arrive over the same WebSocket as alerts
 * (see backendAlerts.ts); this module only does the HTTP calls.
 */
import { ActivityLog, BorderIncident, BorderZone, Camera, GeoLocation, User } from '../types';
import { apiFetch } from '../lib/backend';
import { mockBorderZones } from '../data/mockData';

const json = async <T,>(response: Response): Promise<T> => {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.detail || `Request failed (${response.status})`);
  return data as T;
};

export const fetchIncidents = async () =>
  (await json<{ incidents: BorderIncident[] }>(await apiFetch('/incidents'))).incidents;

export const fetchActivity = async () =>
  (await json<{ activity: ActivityLog[] }>(await apiFetch('/activity?limit=50'))).activity;

export const fetchOfficers = async () =>
  (await json<{ officers: User[] }>(await apiFetch('/officers'))).officers;

export const createIncident = async (incident: Partial<BorderIncident>) =>
  (await json<{ incident: BorderIncident }>(await apiFetch('/incidents', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(incident),
  }))).incident;

export const updateIncident = async (id: string, patch: Partial<BorderIncident>) =>
  (await json<{ incident: BorderIncident }>(await apiFetch(`/incidents/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  }))).incident;

export const deleteIncident = async (id: string) => {
  await json(await apiFetch(`/incidents/${encodeURIComponent(id)}`, { method: 'DELETE' }));
};

export const updateMyLocation = async (location: GeoLocation) =>
  (await json<{ officer?: User }>(await apiFetch('/me/location', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(location),
  }))).officer;

/** Sector boundaries and camera positions are fixed configuration for now. */
export const SECTORS: BorderZone[] = mockBorderZones;

export const CAMERAS: Camera[] = [
  { id: 'cam_alpha_tower', name: 'Alpha Tower', sectorId: 'z1', location: { lat: 32.9486, lng: 75.1042 }, status: 'online', streamType: 'tower', lastPing: '' },
  { id: 'cam_beta_thermal', name: 'Beta Ridge Thermal', sectorId: 'z2', location: { lat: 33.0855, lng: 74.7756 }, status: 'online', streamType: 'thermal', lastPing: '' },
  { id: 'cam_gamma_checkpoint', name: 'Gamma Checkpoint Gate', sectorId: 'z3', location: { lat: 32.8486, lng: 74.8942 }, status: 'maintenance', streamType: 'webcam', lastPing: '' },
];
