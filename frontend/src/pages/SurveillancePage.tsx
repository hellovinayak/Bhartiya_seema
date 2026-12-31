/**
 * SurveillancePage.tsx
 * Production-level real-time surveillance page.
 *
 * Flow:
 *  Camera / uploaded video  →  canvas frame capture  →  POST /detect
 *  →  YOLOv8 results  →  draw bounding boxes  →  if alert_triggered:
 *      show AlertToast + play audio + update admin dispatch log
 *
 * Features:
 *  - Live camera or uploaded-video feed
 *  - YOLOv8 bounding boxes drawn on a canvas overlay
 *  - Real confidence values from the backend
 *  - 60-second per-class email cooldown enforced server-side
 *  - Alert toast popup with captured frame thumbnail
 *  - Thermal mode (CSS filter)
 *  - FPS counter
 *  - Session stats
 *  - Clear "AI engine offline" overlay when the backend is down (no fake detections)
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bell, Camera, Moon, Pause, Play, Settings, Square, Upload, Users, Truck, Siren,
} from 'lucide-react';
import Header from '../components/layout/Header';
import Footer from '../components/layout/Footer';
import AlertToast, { AlertToastData } from '../components/dashboard/AlertToast';
import { useAlerts } from '../contexts/AlertContext';
import { useAuth } from '../contexts/AuthContext';
import { BorderIncident, DetectionLabel, DetectionType } from '../types';
import { apiFetch, authHeaders, backendUrl, frameSrc } from '../lib/backend';

interface Prediction {
  class: string;
  score: number;
  bbox: [number, number, number, number];
  is_alert: boolean;
}

interface BackendAlert {
  id: number;
  detected_class: string;
  confidence: number;
  frame_url: string | null;
}

interface DetectResponse {
  predictions?: Prediction[];
  counts?: Record<string, number>;
  alert_sent?: boolean;
  alerts?: BackendAlert[];
  frame_url?: string | null;
}

interface DispatchEntry {
  id: number;
  timestamp: string;
  cls: string;
  conf: number;
  frameUrl: string | null;
  location: string;
}

// ── Object-type mapping ────────────────────────────────────────────────────────
const mapDetection = (label: string): {
  objectType: DetectionLabel;
  type: DetectionType;
  severity: BorderIncident['severity'];
} => {
  if (label === 'person')                              return { objectType: 'Person',         type: 'person',  severity: 'high' };
  if (['car', 'truck', 'bus'].includes(label))         return { objectType: 'Car',            type: 'vehicle', severity: 'high' };
  if (['motorcycle', 'bicycle'].includes(label))       return { objectType: 'Bike',           type: 'vehicle', severity: 'medium' };
  if (label === 'drone')                               return { objectType: 'Drone',          type: 'drone',   severity: 'critical' };
  if (['cat','dog','horse','cow','bird'].includes(label)) return { objectType: 'Animal',      type: 'unknown', severity: 'low' };
  return { objectType: 'Unknown Object', type: 'unknown', severity: 'medium' };
};

// ── Colour map matching the backend ───────────────────────────────────────────
const BOX_COLORS: Record<string, string> = {
  person:     '#10b981',
  car:        '#3b82f6',
  truck:      '#3b82f6',
  bus:        '#3b82f6',
  motorcycle: '#f59e0b',
  bicycle:    '#f59e0b',
  bird:       '#fde047',
  _default:   '#a78bfa',
};

// ── Main component ─────────────────────────────────────────────────────────────
const SurveillancePage: React.FC = () => {
  // ── Refs ───────────────────────────────────────────────────────────────────
  const videoRef        = useRef<HTMLVideoElement>(null);
  const canvasRef       = useRef<HTMLCanvasElement>(null);
  const fileInputRef    = useRef<HTMLInputElement>(null);
  const deviceLocation  = useRef<{ lat: number; lng: number } | null>(null);
  const isProcessingRef = useRef(false);   // prevents concurrent fetch calls
  const lastFrameTime   = useRef(performance.now());
  const avgConfRef      = useRef(0);
  const nightVisionRef  = useRef(true);

  // ── State ──────────────────────────────────────────────────────────────────
  const [isBackendReady,  setIsBackendReady]  = useState(false);
  const [isDetecting,     setIsDetecting]     = useState(false);
  const [stream,          setStream]          = useState<MediaStream | null>(null);
  const [videoSourceUrl,  setVideoSourceUrl]  = useState<string | null>(null);
  const [isLive,          setIsLive]          = useState(true);
  // Night vision is the default look for the detection feed
  const [thermalMode,     setThermalMode]     = useState(true);
  const [fps,             setFps]             = useState(0);
  const [objectCounts,    setObjectCounts]    = useState<Record<string, number>>({});
  const [sessionStats,    setSessionStats]    = useState({ total_people: 0, total_vehicles: 0, total_alerts: 0 });
  const [dispatchLog,     setDispatchLog]     = useState<DispatchEntry[]>([]);
  const [toastAlerts,     setToastAlerts]     = useState<AlertToastData[]>([]);

  // ── AI Dynamic Configuration State ──────────────────────────────────────────
  const [modelName,          setModelName]          = useState<string>('yolov8n.pt');
  const [minConfidence,      setMinConfidence]      = useState<number>(40);
  const [isUpdatingSettings, setIsUpdatingSettings] = useState<boolean>(false);
  const [settingsError,      setSettingsError]      = useState<string | null>(null);

  useEffect(() => { nightVisionRef.current = thermalMode; }, [thermalMode]);

  const { createIncident } = useAlerts();
  const { user }           = useAuth();

  // ── GPS tracking ───────────────────────────────────────────────────────────
  useEffect(() => {
    if (!('geolocation' in navigator)) return;
    const wid = navigator.geolocation.watchPosition(
      (pos) => {
        deviceLocation.current = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      },
      () => { deviceLocation.current = null; },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 0 },
    );
    return () => navigator.geolocation.clearWatch(wid);
  }, []);

  // ── Backend health probe (polls every 10 s) ────────────────────────────────
  useEffect(() => {
    const check = async () => {
      try {
        const r = await fetch(backendUrl('/health'));
        setIsBackendReady(r.ok);
      } catch {
        setIsBackendReady(false);
      }
    };
    check();
    const id = setInterval(check, 10_000);
    return () => clearInterval(id);
  }, []);

  // ── Cleanup on unmount ─────────────────────────────────────────────────────
  useEffect(() => {
    return () => {
      stream?.getTracks().forEach((t) => t.stop());
      if (videoSourceUrl) URL.revokeObjectURL(videoSourceUrl);
    };
  }, [stream, videoSourceUrl]);

  // ── Fetch AI Configuration from backend ───────────────────────────────────
  useEffect(() => {
    if (!isBackendReady) return;
    const fetchSettings = async () => {
      try {
        const r = await apiFetch('/settings');
        if (r.ok) {
          const d = await r.json();
          setModelName(d.model_name);
          setMinConfidence(Math.round(d.min_confidence * 100));
        }
      } catch (err) {
        console.error('Failed to fetch settings:', err);
      }
    };
    fetchSettings();
  }, [isBackendReady]);

  // ── Send updated AI Settings to backend ───────────────────────────────────
  const updateAISettings = async (model: string, confPercent: number) => {
    if (!isBackendReady) return;
    setIsUpdatingSettings(true);
    setSettingsError(null);
    try {
      const resp = await apiFetch('/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model_name: model,
          min_confidence: Number((confPercent / 100).toFixed(2))
        })
      });
      if (resp.status === 401) {
        throw new Error('Only an admin can change AI settings.');
      }
      if (!resp.ok) {
        const errData = await resp.json().catch(() => ({}));
        throw new Error(errData.detail || 'Failed to update settings');
      }
    } catch (err) {
      setSettingsError(err instanceof Error ? err.message : 'Error updating settings');
      console.error(err);
    } finally {
      setIsUpdatingSettings(false);
    }
  };

  // ── Session stats polling ──────────────────────────────────────────────────
  useEffect(() => {
    if (!isDetecting || !isBackendReady) return;
    const id = setInterval(async () => {
      try {
        const r = await apiFetch('/stats');
        if (r.ok) setSessionStats(await r.json());
      } catch { /* ignore */ }
    }, 3000);
    return () => clearInterval(id);
  }, [isDetecting, isBackendReady]);

  // ── Camera controls ────────────────────────────────────────────────────────
  const stopEverything = useCallback(() => {
    stream?.getTracks().forEach((t) => t.stop());
    setStream(null);
    if (videoSourceUrl) {
      URL.revokeObjectURL(videoSourceUrl);
      setVideoSourceUrl(null);
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
      videoRef.current.src       = '';
    }
    setIsDetecting(false);
    setObjectCounts({});
    isProcessingRef.current = false;
  }, [stream, videoSourceUrl]);

  const startCamera = async () => {
    stopEverything();
    try {
      const ms = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      setStream(ms);
      setIsLive(true);
      if (videoRef.current) {
        videoRef.current.srcObject = ms;
        videoRef.current.src       = '';
      }
      // Signal session start to backend
      apiFetch('/start-detection', { method: 'POST' }).catch(() => {});
      setIsDetecting(true);
    } catch (err) {
      console.error('Camera error:', err);
    }
  };

  const handleVideoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    stopEverything();
    const url = URL.createObjectURL(file);
    setVideoSourceUrl(url);
    setIsLive(false);
    if (videoRef.current) {
      videoRef.current.srcObject = null;
      videoRef.current.src       = url;
      videoRef.current.onloadedmetadata = () => setIsDetecting(true);
    }
    apiFetch('/start-detection', { method: 'POST' }).catch(() => {});
  };

  // ── Alert toast helpers ────────────────────────────────────────────────────
  const pushToast = useCallback((cls: string, confidence: number, frameUrl: string | null) => {
    const toast: AlertToastData = {
      id:         `${cls}-${Date.now()}`,
      cls,
      confidence,
      frameUrl,
      timestamp:  new Date().toLocaleTimeString(),
    };
    setToastAlerts((prev) => [toast, ...prev].slice(0, 5));
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToastAlerts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // ── Core detection loop ────────────────────────────────────────────────────
  const detectFrame = useCallback(() => {
    if (isProcessingRef.current) return;
    const video  = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || !isDetecting) return;
    if (video.paused || video.ended || video.videoWidth === 0) return;

    canvas.width  = video.videoWidth;
    canvas.height = video.videoHeight;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Capture frame to an off-screen canvas → Blob
    const offscreen = document.createElement('canvas');
    offscreen.width  = video.videoWidth;
    offscreen.height = video.videoHeight;
    const offCtx = offscreen.getContext('2d');
    if (!offCtx) return;
    offCtx.drawImage(video, 0, 0);

    offscreen.toBlob(async (blob) => {
      if (!blob) return;
      isProcessingRef.current = true;

      const loc = deviceLocation.current;
      const url = new URL(backendUrl('/detect'));
      if (loc) { url.searchParams.set('lat', String(loc.lat)); url.searchParams.set('lng', String(loc.lng)); }

      const form = new FormData();
      form.append('file', blob, 'frame.jpg');

      try {
        const resp = await fetch(url.toString(), { method: 'POST', body: form, headers: authHeaders() });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);

        const data: DetectResponse = await resp.json();
        const predictions: Prediction[] = data.predictions || [];
        const counts: Record<string, number> = data.counts || {};

        setObjectCounts(counts);

        // Compute rolling average confidence
        if (predictions.length > 0) {
          avgConfRef.current = Math.round(
            (predictions.reduce((s, p) => s + p.score, 0) / predictions.length) * 100
          );
        }

        // Draw bounding boxes
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        predictions.forEach((p) => {
          const [x, y, w, h] = p.bbox;
          const color        = nightVisionRef.current ? (p.is_alert ? '#ff4d4d' : '#39ff6a') : (BOX_COLORS[p.class] ?? BOX_COLORS._default);
          const label        = `${p.class.toUpperCase()}  ${Math.round(p.score * 100)}%`;

          ctx.strokeStyle = color;
          ctx.lineWidth   = 2.5;
          ctx.strokeRect(x, y, w, h);

          const tw = ctx.measureText(label).width + 8;
          ctx.fillStyle = `${color}cc`;
          ctx.fillRect(x, y > 18 ? y - 18 : 0, tw, 18);
          ctx.fillStyle = '#ffffff';
          ctx.font      = 'bold 11px monospace';
          ctx.fillText(label, x + 4, y > 18 ? y - 5 : 13);
        });

        // FPS
        const now = performance.now();
        setFps(Math.round(1000 / Math.max(1, now - lastFrameTime.current)));
        lastFrameTime.current = now;

        // Handle alert — the backend decides (per-class cooldown) and tells us
        // exactly which alerts it stored, so the UI matches the database.
        if (data.alert_sent && data.alerts?.length) {
          for (const alert of data.alerts) {
            const topPred = { class: alert.detected_class, score: alert.confidence / 100 };

            pushToast(topPred.class, topPred.score, alert.frame_url ?? null);

            // Update dispatch log
            setDispatchLog((prev) => [{
              id:        alert.id,
              timestamp: new Date().toLocaleTimeString(),
              cls:       topPred.class,
              conf:      Math.round(topPred.score * 100),
              frameUrl:  alert.frame_url ?? null,
              location:  loc ? `${loc.lat.toFixed(4)}°, ${loc.lng.toFixed(4)}°` : 'GPS unavailable',
            }, ...prev].slice(0, 20));

            // Create incident in AlertContext
            const det = mapDetection(topPred.class);
            createIncident({
              title:        `${det.objectType} detected by YOLO camera`,
              description:  `${det.objectType} detected with ${Math.round(topPred.score * 100)}% confidence. Alert #${alert.id} recorded.`,
              location:     loc ?? { lat: 32.9486, lng: 75.1042 },
              coordinates:  loc ?? { lat: 32.9486, lng: 75.1042 },
              severity:     det.severity,
              priority:     det.severity,
              status:       'reported',
              type:         det.type,
              objectType:   det.objectType,
              zone:         'Sector 7G',
              aiConfidence: Math.round(topPred.score * 100),
              severityScore: Math.min(100, Math.round(topPred.score * 100)),
              source:       'yolo',
              reportedBy:   user?.id ?? 'yolo-engine',
            }).catch(() => {});
          }
        }

      } catch (err) {
        console.error('Detection error:', err);
      } finally {
        isProcessingRef.current = false;
        if (isDetecting) requestAnimationFrame(detectFrame);
      }
    }, 'image/jpeg', 0.65);
  }, [isDetecting, createIncident, user, pushToast]);

  // Start detection loop when isDetecting+backend flip on
  useEffect(() => {
    if (isDetecting && isBackendReady) {
      requestAnimationFrame(detectFrame);
    }
  }, [isDetecting, isBackendReady, detectFrame]);

  // When the backend is down, clear any stale boxes. The render shows an
  // "AI engine offline" banner instead of drawing simulated detections.
  useEffect(() => {
    if (isBackendReady) return;
    const canvas = canvasRef.current;
    canvas?.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
    setObjectCounts({});
    setFps(0);
  }, [isDetecting, isBackendReady]);

  // ── Render ─────────────────────────────────────────────────────────────────
  const hasSource = !!(stream || videoSourceUrl);

  return (
    <div className="min-h-screen flex flex-col">
      {/* Alert toasts */}
      <AlertToast alerts={toastAlerts} onDismiss={dismissToast} />

      <Header />

      <main className="flex-grow bg-army-khaki-50 py-8">
        <div className="container mx-auto px-4">
          <div className="flex flex-col lg:flex-row gap-8">

            {/* ── Left: night-vision detection feed (terminal style) ─────────── */}
            <div className="lg:w-2/3">
              <div className="nv-terminal rounded-lg overflow-hidden border border-[#1f9e44]/60 shadow-[0_0_30px_rgba(57,255,106,0.12)]">

                {/* Feed header */}
                <div className="relative z-10 flex items-center justify-between px-4 py-2.5 border-b nv-rule bg-black/50 text-xs">
                  <div className="flex items-center gap-3">
                    <span className="font-bold tracking-[0.2em]">CAM-01</span>
                    <span className="nv-dim">// {isLive ? 'SECTOR 7G' : 'VIDEO ANALYSIS'}</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="nv-dim">{thermalMode ? 'NV-MODE' : 'DAY-MODE'}</span>
                    <span className={isBackendReady ? '' : 'text-yellow-300'}>
                      {isBackendReady ? 'AI ● ONLINE' : 'AI ○ OFFLINE'}
                    </span>
                    {isDetecting && (
                      <span className="flex items-center gap-1 text-red-400 [text-shadow:0_0_6px_rgba(248,113,113,0.6)]">
                        <span className="h-2 w-2 rounded-full bg-red-500 animate-pulse" />{isLive ? 'LIVE' : 'PLAY'}
                      </span>
                    )}
                  </div>
                </div>

                {/* Video area */}
                <div className="relative aspect-video bg-black flex items-center justify-center overflow-hidden">
                  {!hasSource && (
                    <div className="relative z-10 text-center p-8">
                      <p className="text-sm">$ select --source<span className="nv-cursor" /></p>
                      <p className="nv-dim text-xs mt-1 mb-6">No feed connected</p>
                      <div className="flex flex-col sm:flex-row gap-3 justify-center">
                        <button onClick={startCamera} className="inline-flex items-center justify-center gap-2 rounded border border-[#39ff6a] bg-[#39ff6a]/10 px-5 py-2 text-sm font-bold hover:bg-[#39ff6a]/20">
                          <Camera className="h-4 w-4" />LIVE CAMERA
                        </button>
                        <button onClick={() => fileInputRef.current?.click()} className="inline-flex items-center justify-center gap-2 rounded border nv-rule px-5 py-2 text-sm hover:border-[#39ff6a]">
                          <Upload className="h-4 w-4" />UPLOAD VIDEO
                        </button>
                      </div>
                      <input type="file" ref={fileInputRef} onChange={handleVideoUpload} accept="video/*" className="hidden" />
                      {!isBackendReady && (
                        <p className="mt-6 text-xs text-yellow-300 [text-shadow:none]">
                          AI engine offline — start the backend: cd backend &amp;&amp; uvicorn main:app --port 8000
                        </p>
                      )}
                    </div>
                  )}

                  <video
                    ref={videoRef}
                    autoPlay loop={!isLive} playsInline muted
                    onPlay={() => { if (isDetecting && isBackendReady) requestAnimationFrame(detectFrame); }}
                    className={`w-full h-full object-contain ${thermalMode ? 'nv-video' : ''} ${!hasSource ? 'hidden' : 'block'}`}
                  />
                  <canvas ref={canvasRef} className="absolute top-0 left-0 w-full h-full object-contain pointer-events-none" />
                  {hasSource && thermalMode && <div className="nv-overlay" />}

                  {/* HUD */}
                  {hasSource && (
                    <div className="pointer-events-none absolute inset-0 text-[11px]">
                      {/* corner brackets */}
                      <span className="absolute left-3 top-3 h-6 w-6 border-l-2 border-t-2 border-[#39ff6a]/70" />
                      <span className="absolute right-3 top-3 h-6 w-6 border-r-2 border-t-2 border-[#39ff6a]/70" />
                      <span className="absolute left-3 bottom-3 h-6 w-6 border-l-2 border-b-2 border-[#39ff6a]/70" />
                      <span className="absolute right-3 bottom-3 h-6 w-6 border-r-2 border-b-2 border-[#39ff6a]/70" />
                      {/* centre reticle */}
                      <span className="absolute left-1/2 top-1/2 h-8 w-px -translate-x-1/2 -translate-y-1/2 bg-[#39ff6a]/40" />
                      <span className="absolute left-1/2 top-1/2 h-px w-8 -translate-x-1/2 -translate-y-1/2 bg-[#39ff6a]/40" />

                      <div className="absolute left-6 top-5 space-y-0.5">
                        <div><span className="text-red-400">● REC</span> &nbsp;{fps} FPS</div>
                        <div className="nv-dim">CONF AVG {avgConfRef.current > 0 ? `${avgConfRef.current}%` : '--'}</div>
                      </div>
                      <div className="absolute right-6 top-5 text-right space-y-0.5">
                        <div>{new Date().toLocaleTimeString('en-IN', { hour12: false })}</div>
                        <div className="nv-dim">{modelName.replace('.pt', '').toUpperCase()}</div>
                      </div>
                      <div className="absolute left-6 bottom-5 nv-dim">
                        {deviceLocation.current
                          ? `${deviceLocation.current.lat.toFixed(4)}°, ${deviceLocation.current.lng.toFixed(4)}°`
                          : 'GPS ACQUIRING…'}
                      </div>
                      <div className="absolute right-6 bottom-5 text-right">
                        {Object.entries(objectCounts).map(([label, count]) => `${label.toUpperCase()}:${count}`).join('  ') || 'NO TARGETS'}
                      </div>
                    </div>
                  )}

                  {hasSource && !isBackendReady && (
                    <div className="absolute inset-x-0 bottom-0 bg-red-900/85 text-red-50 text-xs px-4 py-2 text-center [text-shadow:none]">
                      AI ENGINE OFFLINE — no detection is running. Start the backend on port 8000.
                    </div>
                  )}
                </div>

                {/* Controls bar */}
                {hasSource && (
                  <div className="relative z-10 px-4 py-2.5 border-t nv-rule bg-black/50 flex items-center justify-between flex-wrap gap-3 text-xs">
                    <div className="flex gap-2">
                      <button onClick={stopEverything} className="inline-flex items-center gap-1.5 rounded border border-red-500/70 px-3 py-1.5 text-red-300 hover:bg-red-500/10 [text-shadow:none]">
                        <Square className="h-3 w-3 fill-current" />STOP
                      </button>
                      {!isLive && videoRef.current && (
                        <button
                          onClick={() => {
                            if (videoRef.current?.paused) videoRef.current.play();
                            else videoRef.current?.pause();
                          }}
                          className="inline-flex items-center gap-1.5 rounded border nv-rule px-3 py-1.5 hover:border-[#39ff6a]"
                        >
                          {videoRef.current?.paused
                            ? <><Play className="h-3 w-3 fill-current" />PLAY</>
                            : <><Pause className="h-3 w-3 fill-current" />PAUSE</>}
                        </button>
                      )}
                    </div>
                    <button
                      onClick={() => setThermalMode((v) => !v)}
                      aria-pressed={thermalMode}
                      className={`inline-flex items-center gap-1.5 rounded border px-3 py-1.5 ${thermalMode ? 'border-[#39ff6a] bg-[#39ff6a]/15' : 'nv-rule hover:border-[#39ff6a]'}`}
                    >
                      <Moon className="h-3 w-3" />NIGHT VISION: {thermalMode ? 'ON' : 'OFF'}
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* ── Right: detection control (normal UI) ───────────────────────── */}
            <aside className="lg:w-1/3 space-y-5">
              {/* Status + session */}
              <section className="bg-white rounded-xl shadow-md border border-gray-200 overflow-hidden">
                <div className="px-5 py-4 border-b flex items-center justify-between">
                  <h3 className="font-headline font-bold text-army-green-800 flex items-center gap-2">
                    <Siren className="h-5 w-5" />Detection
                  </h3>
                  <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full border ${isBackendReady ? 'text-green-700 bg-green-50 border-green-200' : 'text-amber-700 bg-amber-50 border-amber-200'}`}>
                    {isBackendReady ? 'AI online' : 'AI offline'}
                  </span>
                </div>
                <div className="p-5 space-y-4">
                  <div>
                    <p className="text-xs font-semibold text-gray-500 mb-2">In view now</p>
                    {isDetecting && Object.keys(objectCounts).length > 0 ? (
                      <div className="flex flex-wrap gap-2">
                        {Object.entries(objectCounts).map(([label, count]) => (
                          <span key={label} className="inline-flex items-center gap-1.5 rounded-full bg-army-khaki-100 px-3 py-1 text-sm font-semibold text-army-green-900 capitalize">
                            {label}<span className="rounded-full bg-army-green-800 px-1.5 text-xs text-army-gold tabular-nums">{count}</span>
                          </span>
                        ))}
                      </div>
                    ) : (
                      <p className="text-sm text-gray-400">{isDetecting ? 'Scanning…' : 'Start a camera or video to begin.'}</p>
                    )}
                  </div>

                  <div className="grid grid-cols-3 gap-3">
                    {([
                      ['Alerts', sessionStats.total_alerts, <Bell key="b" className="h-4 w-4" />],
                      ['People seen', sessionStats.total_people, <Users key="u" className="h-4 w-4" />],
                      ['Vehicles seen', sessionStats.total_vehicles, <Truck key="t" className="h-4 w-4" />],
                    ] as const).map(([label, val, icon]) => (
                      <div key={label} className="rounded-lg border border-gray-200 p-3">
                        <div className="text-gray-400">{icon}</div>
                        <div className="mt-1 text-xl font-headline font-black text-army-green-900 tabular-nums">{val}</div>
                        <div className="text-[11px] text-gray-500">{label}</div>
                      </div>
                    ))}
                  </div>
                  <p className="text-[11px] text-gray-400">People/vehicles are counted per analysed frame this session.</p>
                </div>
              </section>

              {/* AI settings */}
              <section className="bg-white rounded-xl shadow-md border border-gray-200 overflow-hidden">
                <div className="px-5 py-4 border-b flex items-center justify-between">
                  <h3 className="font-headline font-bold text-army-green-800 flex items-center gap-2">
                    <Settings className="h-5 w-5" />AI settings
                  </h3>
                  {isUpdatingSettings && <span className="text-xs text-army-gold font-semibold animate-pulse">Applying…</span>}
                </div>
                <div className="p-5 space-y-4">
                  <label className="block">
                    <span className="text-xs font-semibold text-gray-500">Model</span>
                    <select
                      value={modelName}
                      onChange={async (e) => {
                        const nextModel = e.target.value;
                        setModelName(nextModel);
                        await updateAISettings(nextModel, minConfidence);
                      }}
                      disabled={isUpdatingSettings || !isBackendReady}
                      className="form-input mt-1 text-sm disabled:opacity-60"
                    >
                      <option value="yolov8n.pt">Nano — fastest</option>
                      <option value="yolov8s.pt">Small — balanced</option>
                      <option value="yolov8m.pt">Medium — more accurate</option>
                      <option value="yolov8l.pt">Large — most accurate, slow</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className="flex justify-between text-xs font-semibold text-gray-500">
                      <span>Confidence threshold</span>
                      <span className="text-army-green-800 tabular-nums">{minConfidence}%</span>
                    </span>
                    <input
                      type="range"
                      min="20"
                      max="90"
                      step="5"
                      value={minConfidence}
                      onChange={(e) => setMinConfidence(Number(e.target.value))}
                      onMouseUp={() => updateAISettings(modelName, minConfidence)}
                      onTouchEnd={() => updateAISettings(modelName, minConfidence)}
                      onKeyUp={() => updateAISettings(modelName, minConfidence)}
                      disabled={isUpdatingSettings || !isBackendReady}
                      className="mt-2 w-full accent-army-green-700 cursor-pointer disabled:opacity-60"
                    />
                  </label>
                  {settingsError && (
                    <p className="rounded-md bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">{settingsError}</p>
                  )}
                </div>
              </section>

              {/* Alert log */}
              <section className="bg-white rounded-xl shadow-md border border-gray-200 overflow-hidden">
                <div className="px-5 py-4 border-b flex items-center justify-between">
                  <h3 className="font-headline font-bold text-army-green-800 flex items-center gap-2">
                    <Bell className="h-5 w-5" />Alerts this session
                  </h3>
                  <span className="text-xs font-semibold text-gray-500 tabular-nums">{dispatchLog.length}</span>
                </div>
                <ul className="max-h-72 overflow-y-auto divide-y custom-scrollbar">
                  {dispatchLog.length > 0 ? dispatchLog.map((entry) => (
                    <li key={entry.id} className="flex items-center gap-3 px-5 py-3">
                      {entry.frameUrl ? (
                        <img src={frameSrc(entry.frameUrl)} alt={`Captured frame: ${entry.cls}`} className="h-11 w-16 rounded object-cover border border-gray-200 shrink-0" />
                      ) : (
                        <span className="h-11 w-16 rounded bg-gray-100 shrink-0" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold capitalize text-army-green-900">{entry.cls}</span>
                          <span className="text-xs text-gray-400 tabular-nums">{entry.timestamp}</span>
                        </div>
                        <div className="text-xs text-gray-500 truncate">{entry.conf}% confidence · {entry.location}</div>
                      </div>
                    </li>
                  )) : (
                    <li className="px-5 py-6 text-center text-sm text-gray-400">No alerts yet</li>
                  )}
                </ul>
              </section>
            </aside>
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
};

export default SurveillancePage;
