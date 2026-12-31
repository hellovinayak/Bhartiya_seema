/**
 * Google Maps tiles for Leaflet, via the official Google Map Tiles API.
 *
 * Needs VITE_GOOGLE_MAPS_API_KEY with the "Map Tiles API" enabled in Google
 * Cloud. Restrict the key to your site's HTTP referrers: it is visible in the
 * browser. When the key is missing or rejected, callers fall back to free
 * Esri tiles (English labels), so the map always renders.
 */
import { useEffect, useState } from 'react';

export type MapLayer = 'road' | 'satellite' | 'terrain';

const API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();

// Google keys look like "AIza…" (39 chars); skip obvious placeholders.
export const googleMapsConfigured = /^AIza[\w-]{35}$/.test(API_KEY);

const SESSION_BODY: Record<MapLayer, object> = {
  road: { mapType: 'roadmap' },
  satellite: { mapType: 'satellite', layerTypes: ['layerRoadmap'] }, // imagery + labels
  terrain: { mapType: 'terrain', layerTypes: ['layerRoadmap'] },
};

const CACHE_PREFIX = 'bs_gmt_session_';

interface CachedSession {
  session: string;
  expiry: number; // ms epoch
}

const readCache = (layer: MapLayer): string | null => {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + layer);
    if (!raw) return null;
    const cached: CachedSession = JSON.parse(raw);
    // Refresh an hour before Google's expiry
    return cached.expiry - Date.now() > 3_600_000 ? cached.session : null;
  } catch {
    return null;
  }
};

const writeCache = (layer: MapLayer, session: string, expirySeconds: number) => {
  try {
    localStorage.setItem(
      CACHE_PREFIX + layer,
      JSON.stringify({ session, expiry: expirySeconds * 1000 } satisfies CachedSession),
    );
  } catch {
    /* storage unavailable */
  }
};

const inflight: Partial<Record<MapLayer, Promise<string>>> = {};

const createSession = (layer: MapLayer): Promise<string> => {
  const cached = readCache(layer);
  if (cached) return Promise.resolve(cached);
  if (inflight[layer]) return inflight[layer]!;

  const request = fetch(`https://tile.googleapis.com/v1/createSession?key=${API_KEY}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...SESSION_BODY[layer],
      language: 'en-US',
      region: 'IN', // borders and names as shown in India
      scale: 'scaleFactor2x',
      highDpi: true,
    }),
  })
    .then(async (response) => {
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.session) {
        throw new Error(data?.error?.message || `Google Map Tiles API: HTTP ${response.status}`);
      }
      writeCache(layer, data.session, Number(data.expiry));
      return data.session as string;
    })
    .finally(() => {
      delete inflight[layer];
    });

  inflight[layer] = request;
  return request;
};

export interface TileSource {
  url: string;
  attribution: string;
  /** Optional transparent labels layer drawn on top (fallback satellite). */
  overlayUrl?: string;
  provider: 'google' | 'esri';
  maxZoom: number;
}

const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services';
const ESRI_ATTRIBUTION = 'Tiles &copy; Esri &mdash; Esri, HERE, Garmin, USGS, and the GIS User Community';

const FALLBACK: Record<MapLayer, TileSource> = {
  road: {
    url: `${ESRI}/World_Street_Map/MapServer/tile/{z}/{y}/{x}`,
    attribution: ESRI_ATTRIBUTION,
    provider: 'esri',
    maxZoom: 19,
  },
  satellite: {
    url: `${ESRI}/World_Imagery/MapServer/tile/{z}/{y}/{x}`,
    overlayUrl: `${ESRI}/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}`,
    attribution: ESRI_ATTRIBUTION,
    provider: 'esri',
    maxZoom: 19,
  },
  terrain: {
    url: `${ESRI}/World_Topo_Map/MapServer/tile/{z}/{y}/{x}`,
    attribution: ESRI_ATTRIBUTION,
    provider: 'esri',
    maxZoom: 19,
  },
};

const googleSource = (session: string, layer: MapLayer): TileSource => ({
  url: `https://tile.googleapis.com/v1/2dtiles/{z}/{x}/{y}?session=${session}&key=${API_KEY}`,
  attribution: `Map data &copy;${new Date().getFullYear()} Google`,
  provider: 'google',
  maxZoom: layer === 'terrain' ? 15 : 20,
});

/** Tile source for a layer: Google when the key works, Esri otherwise. */
export const useMapTiles = (layer: MapLayer) => {
  const [source, setSource] = useState<TileSource>(() => {
    const cached = googleMapsConfigured ? readCache(layer) : null;
    return cached ? googleSource(cached, layer) : FALLBACK[layer];
  });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!googleMapsConfigured) {
      setSource(FALLBACK[layer]);
      return;
    }
    let cancelled = false;
    createSession(layer)
      .then((session) => {
        if (cancelled) return;
        setSource(googleSource(session, layer));
        setError(null);
      })
      .catch((err: Error) => {
        if (cancelled) return;
        console.warn('Google Maps unavailable, using Esri tiles:', err.message);
        setSource(FALLBACK[layer]);
        setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [layer]);

  return { source, error };
};
