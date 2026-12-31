/**
 * Map tiles for Leaflet.
 *
 * Free sources (no key): OpenStreetMap, OpenTopoMap and Esri.
 * Google Maps (official Map Tiles API) is offered as well when
 * VITE_GOOGLE_MAPS_API_KEY is set; restrict that key to your site's
 * referrers, since it is visible in the browser. If Google fails, the
 * first free source is used, so the map always renders.
 *
 * The chosen source per view is remembered in localStorage.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';

export type MapLayer = 'road' | 'satellite' | 'terrain' | 'dark';
export type ProviderId = 'google' | 'osm' | 'osmhot' | 'esri' | 'opentopo';

const API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();

// Google keys look like "AIza…" (39 chars); skip obvious placeholders.
export const googleMapsConfigured = /^AIza[\w-]{35}$/.test(API_KEY);

export interface TileSource {
  url: string;
  attribution: string;
  /** Optional transparent labels layer drawn on top. */
  overlayUrl?: string;
  provider: ProviderId;
  maxZoom: number;
  subdomains?: string;
}

export interface SourceOption {
  id: ProviderId;
  label: string;
}

// ── Free sources ─────────────────────────────────────────────────────────────

const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services';
const ESRI_ATTR = 'Tiles &copy; Esri &mdash; Esri, HERE, Garmin, USGS, and the GIS User Community';
const OSM_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

const FREE: Record<MapLayer, (TileSource & { label: string })[]> = {
  road: [
    {
      label: 'OpenStreetMap',
      provider: 'osm',
      url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      attribution: OSM_ATTR,
      maxZoom: 19,
    },
    {
      label: 'OSM Humanitarian',
      provider: 'osmhot',
      url: 'https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png',
      subdomains: 'abc',
      attribution: `${OSM_ATTR}, style by <a href="https://www.hotosm.org/">HOT</a>`,
      maxZoom: 19,
    },
    {
      label: 'Esri Streets',
      provider: 'esri',
      url: `${ESRI}/World_Street_Map/MapServer/tile/{z}/{y}/{x}`,
      attribution: ESRI_ATTR,
      maxZoom: 19,
    },
  ],
  satellite: [
    {
      label: 'Esri Imagery',
      provider: 'esri',
      url: `${ESRI}/World_Imagery/MapServer/tile/{z}/{y}/{x}`,
      overlayUrl: `${ESRI}/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}`,
      attribution: ESRI_ATTR,
      maxZoom: 19,
    },
  ],
  terrain: [
    {
      label: 'OpenTopoMap',
      provider: 'opentopo',
      url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
      subdomains: 'abc',
      attribution: `${OSM_ATTR}, SRTM | Style &copy; <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA)`,
      maxZoom: 17,
    },
    {
      label: 'Esri Topographic',
      provider: 'esri',
      url: `${ESRI}/World_Topo_Map/MapServer/tile/{z}/{y}/{x}`,
      attribution: ESRI_ATTR,
      maxZoom: 19,
    },
  ],
  dark: [
    {
      label: 'Esri Dark Gray',
      provider: 'esri',
      url: `${ESRI}/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}`,
      overlayUrl: `${ESRI}/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}`,
      attribution: ESRI_ATTR,
      maxZoom: 16,
    },
  ],
};

// ── Google Map Tiles API ─────────────────────────────────────────────────────

const GOOGLE_LAYERS: Partial<Record<MapLayer, object>> = {
  road: { mapType: 'roadmap' },
  satellite: { mapType: 'satellite', layerTypes: ['layerRoadmap'] }, // imagery + labels
  terrain: { mapType: 'terrain', layerTypes: ['layerRoadmap'] },
};

const CACHE_PREFIX = 'bs_gmt_session_';

const readCache = (layer: MapLayer): string | null => {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + layer);
    if (!raw) return null;
    const cached: { session: string; expiry: number } = JSON.parse(raw);
    // Refresh an hour before Google's expiry
    return cached.expiry - Date.now() > 3_600_000 ? cached.session : null;
  } catch {
    return null;
  }
};

const writeCache = (layer: MapLayer, session: string, expirySeconds: number) => {
  try {
    localStorage.setItem(CACHE_PREFIX + layer, JSON.stringify({ session, expiry: expirySeconds * 1000 }));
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
      ...GOOGLE_LAYERS[layer],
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

const googleSource = (session: string, layer: MapLayer): TileSource => ({
  url: `https://tile.googleapis.com/v1/2dtiles/{z}/{x}/{y}?session=${session}&key=${API_KEY}`,
  attribution: `Map data &copy;${new Date().getFullYear()} Google`,
  provider: 'google',
  maxZoom: layer === 'terrain' ? 15 : 20,
});

// ── Choice per view ──────────────────────────────────────────────────────────

const PREF_PREFIX = 'bs_map_source_';

/** Sources offered for a view, best first. */
export const sourcesFor = (layer: MapLayer): SourceOption[] => [
  ...(googleMapsConfigured && GOOGLE_LAYERS[layer] ? [{ id: 'google' as const, label: 'Google Maps' }] : []),
  ...FREE[layer].map(({ provider, label }) => ({ id: provider, label })),
];

const readPref = (layer: MapLayer): ProviderId | null => {
  try {
    return localStorage.getItem(PREF_PREFIX + layer) as ProviderId | null;
  } catch {
    return null;
  }
};

const freeSource = (layer: MapLayer, id?: ProviderId | null): TileSource =>
  FREE[layer].find((s) => s.provider === id) ?? FREE[layer][0];

/**
 * Tiles for a view. Returns the source, the options for that view and a
 * setter to switch source (remembered per view).
 */
export const useMapTiles = (layer: MapLayer) => {
  const options = useMemo(() => sourcesFor(layer), [layer]);
  const pick = useCallback(
    (l: MapLayer): ProviderId => {
      const pref = readPref(l);
      const available = sourcesFor(l);
      return pref && available.some((o) => o.id === pref) ? pref : available[0].id;
    },
    [],
  );

  const [provider, setProviderState] = useState<ProviderId>(() => pick(layer));
  const [source, setSource] = useState<TileSource>(() => freeSource(layer, provider));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setProviderState(pick(layer)), [layer, pick]);

  useEffect(() => {
    if (provider !== 'google') {
      setSource(freeSource(layer, provider));
      setError(null);
      return;
    }
    const cached = readCache(layer);
    if (cached) setSource(googleSource(cached, layer));
    let cancelled = false;
    createSession(layer)
      .then((session) => {
        if (cancelled) return;
        setSource(googleSource(session, layer));
        setError(null);
      })
      .catch((err: Error) => {
        if (cancelled) return;
        console.warn('Google Maps unavailable, using a free map:', err.message);
        setSource(freeSource(layer));
        setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [layer, provider]);

  const setProvider = useCallback((id: ProviderId) => {
    try {
      localStorage.setItem(PREF_PREFIX + layer, id);
    } catch {
      /* storage unavailable */
    }
    setProviderState(id);
  }, [layer]);

  return { source, error, options, provider, setProvider };
};
