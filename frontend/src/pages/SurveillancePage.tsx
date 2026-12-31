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
  Camera, Gauge, Moon, Pause, Play, Square, Upload, Video,
} from 'lucide-react';
import Header from '../components/layout/Header';
import Footer from '../components/layout/Footer';
import AlertToast, { AlertToastData } from '../components/dashboard/AlertToast';
import { useAlerts } from '../contexts/AlertContext';
import { useAuth } from '../contexts/AuthContext';
import { BorderIncident, DetectionLabel, DetectionType } from '../types';
import { adminAuthHeaders, backendUrl } from '../lib/backend';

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

  // ── State ──────────────────────────────────────────────────────────────────
  const [isBackendReady,  setIsBackendReady]  = useState(false);
  const [isDetecting,     setIsDetecting]     = useState(false);
  const [stream,          setStream]          = useState<MediaStream | null>(null);
  const [videoSourceUrl,  setVideoSourceUrl]  = useState<string | null>(null);
  const [isLive,          setIsLive]          = useState(true);
  const [thermalMode,     setThermalMode]     = useState(false);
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
        const r = await fetch(backendUrl('/settings'));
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
      const resp = await fetch(backendUrl('/settings'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...adminAuthHeaders() },
        body: JSON.stringify({
          model_name: model,
          min_confidence: Number((confPercent / 100).toFixed(2))
        })
      });
      if (resp.status === 401) {
        throw new Error('Admin login required to change AI settings (sign in at /admin/login).');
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
        const r = await fetch(backendUrl('/stats'));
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
      fetch(backendUrl('/start-detection'), { method: 'POST' }).catch(() => {});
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
    fetch(backendUrl('/start-detection'), { method: 'POST' }).catch(() => {});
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
        const resp = await fetch(url.toString(), { method: 'POST', body: form });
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
          const color        = BOX_COLORS[p.class] ?? BOX_COLORS._default;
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

            {/* ── Left: Video feed ────────────────────────────────────────── */}
            <div className="lg:w-2/3">
              <div className="bg-army-green-800 rounded-lg shadow-army overflow-hidden relative border-2 border-army-gold/30">

                {/* Feed header */}
                <div className="flex items-center justify-between p-4 bg-army-green-900 border-b border-army-gold/20">
                  <div className="flex items-center space-x-2">
                    <Video className="h-5 w-5 text-army-gold" />
                    <h2 className="text-white font-headline font-bold">
                      {isLive ? 'Surveillance Feed – Sector 7G' : 'Video Analysis Mode'}
                    </h2>
                  </div>
                  <div className="flex items-center space-x-2">
                    {isDetecting && (
                      <span className="flex h-2 w-2 relative">
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75" />
                        <span className="relative inline-flex rounded-full h-2 w-2 bg-red-500" />
                      </span>
                    )}
                    <span className={`${isLive ? 'text-red-500' : 'text-army-gold'} text-xs font-bold tracking-widest`}>
                      {isLive ? 'LIVE' : 'ANALYSIS'}
                    </span>
                  </div>
                </div>

                {/* Video area */}
                <div className="relative aspect-video bg-black flex items-center justify-center overflow-hidden">
                  {!hasSource && (
                    <div className="text-center p-8 z-10">
                      <Camera className="h-16 w-16 text-army-khaki-400 mx-auto mb-4 opacity-50" />
                      <p className="text-army-khaki-200 mb-6 font-medium">
                        Select a surveillance source to begin monitoring
                      </p>
                      <div className="flex flex-col sm:flex-row gap-4 justify-center">
                        <button onClick={startCamera} className="btn btn-primary flex items-center justify-center space-x-2 px-6">
                          <Camera className="h-4 w-4" /><span>Use Live Camera</span>
                        </button>
                        <button onClick={() => fileInputRef.current?.click()} className="btn btn-secondary flex items-center justify-center space-x-2 px-6">
                          <Upload className="h-4 w-4" /><span>Upload Video</span>
                        </button>
                      </div>
                      <input type="file" ref={fileInputRef} onChange={handleVideoUpload} accept="video/*" className="hidden" />
                      {!isBackendReady && (
                        <div className="mt-6 p-3 bg-yellow-900/30 border border-yellow-700/50 rounded text-xs text-yellow-400 font-mono text-center">
                          AI engine offline — start the backend to enable detection<br />
                          <span className="opacity-70">cd backend &amp;&amp; uvicorn main:app --port 8000</span>
                        </div>
                      )}
                    </div>
                  )}

                  <video
                    ref={videoRef}
                    autoPlay loop={!isLive} playsInline muted
                    onPlay={() => { if (isDetecting && isBackendReady) requestAnimationFrame(detectFrame); }}
                    className={`w-full h-full object-contain ${thermalMode ? 'nv-video' : ''} ${!hasSource ? 'hidden' : 'block'}`}
                  />
                  {hasSource && thermalMode && <div className="nv-overlay" />}
                  <canvas ref={canvasRef} className="absolute top-0 left-0 w-full h-full object-contain pointer-events-none" />

                  {hasSource && !isBackendReady && (
                    <div className="absolute inset-x-0 bottom-0 bg-red-900/85 text-red-50 text-xs font-mono px-4 py-2 text-center">
                      AI ENGINE OFFLINE — no detection is running. Start the backend on port 8000.
                    </div>
                  )}

                  {hasSource && (
                    <div className="absolute left-4 top-4 flex items-center gap-3 text-xs font-mono">
                      <span className="px-2 py-1 rounded bg-red-600 text-white font-bold flex items-center gap-1">
                        <span className="h-2 w-2 rounded-full bg-white animate-pulse" />REC
                      </span>
                      <span className="px-2 py-1 rounded bg-black/60 text-army-gold">{fps} FPS</span>
                      {thermalMode && (
                        <span className="px-2 py-1 rounded bg-black/60 text-[#39ff6a]">NV</span>
                      )}
                    </div>
                  )}
                </div>

                {/* Controls bar */}
                {hasSource && (
                  <div className="p-4 bg-army-green-900 border-t border-army-gold/20 flex items-center justify-between flex-wrap gap-3">
                    <div className="flex space-x-3">
                      <button onClick={stopEverything} className="btn bg-army-red-600 hover:bg-army-red-700 text-white text-xs py-2 flex items-center">
                        <Square className="h-3 w-3 mr-1.5 fill-current" />Stop
                      </button>
                      {!isLive && videoRef.current && (
                        <button
                          onClick={() => {
                            if (videoRef.current?.paused) videoRef.current.play();
                            else videoRef.current?.pause();
                          }}
                          className="btn bg-army-gold hover:bg-army-gold/80 text-army-green-900 text-xs py-2 flex items-center font-bold"
                        >
                          {videoRef.current?.paused
                            ? <><Play className="h-3 w-3 mr-1.5 fill-current" />Play</>
                            : <><Pause className="h-3 w-3 mr-1.5 fill-current" />Pause</>}
                        </button>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => setThermalMode((v) => !v)}
                        aria-pressed={thermalMode}
                        className={`btn text-xs py-2 flex items-center ${thermalMode ? 'bg-[#39ff6a] text-black' : 'btn-secondary'}`}
                      >
                        <Moon className="h-3 w-3 mr-1.5" />Night Vision
                      </button>
                      <span className="hidden md:inline-flex items-center text-army-khaki-300 text-[10px] font-mono">
                        <Gauge className="h-3 w-3 mr-1" />
                        CONF AVG: {avgConfRef.current > 0 ? `${avgConfRef.current}%` : '--'}
                      </span>
                    </div>
                    <div className="text-army-khaki-300 text-[10px] font-mono text-right">
                      <div>COORD: {deviceLocation.current ? `${deviceLocation.current.lat.toFixed(4)}° N, ${deviceLocation.current.lng.toFixed(4)}° E` : 'GPS Acquiring...'}</div>
                      <div className="text-army-gold">SYS_TIME: {new Date().toLocaleTimeString('en-IN')}</div>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* ── Right: night-vision command terminal ─────────────────────── */}
            <aside className="lg:w-1/3">
              <div className="nv-terminal rounded-lg border border-[#1f9e44]/50 shadow-[0_0_24px_rgba(57,255,106,0.12)] overflow-hidden lg:sticky lg:top-36">
                {/* Title bar */}
                <div className="flex items-center justify-between px-4 py-2 border-b nv-rule bg-black/40">
                  <div className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-full bg-red-500/80" />
                    <span className="h-2.5 w-2.5 rounded-full bg-yellow-400/80" />
                    <span className="h-2.5 w-2.5 rounded-full bg-[#39ff6a]/80" />
                  </div>
                  <span className="text-[10px] tracking-[0.25em] nv-dim">SEEMA://DETECT</span>
                  <span className={`text-[10px] font-bold ${isBackendReady ? '' : 'text-yellow-300'}`}>
                    {isBackendReady ? '● ONLINE' : '○ OFFLINE'}
                  </span>
                </div>

                <div className="p-4 space-y-4 text-xs relative z-10">
                  {/* Status */}
                  <div>
                    <p className="nv-dim">$ status</p>
                    <dl className="mt-1 grid grid-cols-[auto,1fr] gap-x-4 gap-y-0.5">
                      <dt className="nv-dim">engine</dt><dd>{modelName}</dd>
                      <dt className="nv-dim">feed</dt>
                      <dd>{hasSource ? (isLive ? 'LIVE CAMERA' : 'VIDEO FILE') : 'NO SOURCE'}{thermalMode ? ' · NV' : ''}</dd>
                      <dt className="nv-dim">fps</dt><dd>{hasSource && isBackendReady ? fps : '--'}</dd>
                      <dt className="nv-dim">gps</dt>
                      <dd>{deviceLocation.current ? `${deviceLocation.current.lat.toFixed(4)}, ${deviceLocation.current.lng.toFixed(4)}` : 'acquiring…'}</dd>
                    </dl>
                  </div>

                  {/* Live detections */}
                  <div className="border-t nv-rule pt-3">
                    <p className="nv-dim flex justify-between">
                      <span>$ detect --live</span>
                      {isDetecting && isBackendReady && <span className="animate-pulse">● REC</span>}
                    </p>
                    {isDetecting && Object.keys(objectCounts).length > 0 ? (
                      <ul className="mt-1 space-y-0.5">
                        {Object.entries(objectCounts).map(([label, count]) => (
                          <li key={label} className="flex items-baseline gap-2 uppercase">
                            <span>{label}</span>
                            <span className="flex-1 border-b border-dotted nv-rule translate-y-[-3px]" />
                            <span className="font-bold tabular-nums">{String(count).padStart(2, '0')}</span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mt-1 nv-dim">{isDetecting ? 'scanning sector…' : 'idle — select a source'}</p>
                    )}
                  </div>

                  {/* Session totals */}
                  <div className="border-t nv-rule pt-3">
                    <p className="nv-dim">$ session</p>
                    <div className="mt-1 grid grid-cols-3 gap-2 text-center">
                      {([
                        ['PEOPLE', sessionStats.total_people],
                        ['VEHICLES', sessionStats.total_vehicles],
                        ['ALERTS', sessionStats.total_alerts],
                      ] as const).map(([label, val]) => (
                        <div key={label} className="rounded border nv-rule bg-black/30 py-2">
                          <div className="text-lg font-bold tabular-nums">{String(val).padStart(3, '0')}</div>
                          <div className="text-[9px] nv-dim tracking-widest">{label}</div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Config */}
                  <div className="border-t nv-rule pt-3 space-y-2">
                    <p className="nv-dim flex justify-between">
                      <span>$ config</span>
                      {isUpdatingSettings && <span className="animate-pulse">applying…</span>}
                    </p>
                    <label className="flex items-center gap-3">
                      <span className="nv-dim w-16 shrink-0">model</span>
                      <select
                        value={modelName}
                        onChange={async (e) => {
                          const nextModel = e.target.value;
                          setModelName(nextModel);
                          await updateAISettings(nextModel, minConfidence);
                        }}
                        disabled={isUpdatingSettings || !isBackendReady}
                        className="flex-1 bg-black/60 border nv-rule rounded px-2 py-1 text-[#39ff6a] focus:outline-none focus:border-[#39ff6a] disabled:opacity-50"
                      >
                        <option value="yolov8n.pt">yolov8n · nano · fast</option>
                        <option value="yolov8s.pt">yolov8s · small · balanced</option>
                        <option value="yolov8m.pt">yolov8m · medium · accurate</option>
                        <option value="yolov8l.pt">yolov8l · large · heavy</option>
                      </select>
                    </label>
                    <label className="flex items-center gap-3">
                      <span className="nv-dim w-16 shrink-0">threshold</span>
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
                        className="flex-1 cursor-pointer disabled:opacity-50"
                      />
                      <span className="w-10 text-right font-bold tabular-nums">{minConfidence}%</span>
                    </label>
                    {settingsError && <p className="text-red-400 [text-shadow:none]">! {settingsError}</p>}
                  </div>

                  {/* Alert log */}
                  <div className="border-t nv-rule pt-3">
                    <p className="nv-dim flex justify-between">
                      <span>$ tail -f alerts.log</span>
                      <span>{dispatchLog.length}</span>
                    </p>
                    <ul className="mt-1 max-h-64 overflow-y-auto space-y-1.5 pr-1 custom-scrollbar">
                      {dispatchLog.map((entry) => (
                        <li key={entry.id} className="flex items-center gap-2">
                          {entry.frameUrl && (
                            <img
                              src={backendUrl(entry.frameUrl)}
                              alt={`Captured frame: ${entry.cls}`}
                              className="nv-video w-12 h-9 object-cover rounded border nv-rule shrink-0"
                            />
                          )}
                          <div className="min-w-0 leading-tight">
                            <div>
                              <span className="nv-dim">[{entry.timestamp}]</span>{' '}
                              <span className="text-red-400 [text-shadow:0_0_6px_rgba(248,113,113,0.5)]">ALERT</span>{' '}
                              <span className="uppercase font-bold">{entry.cls}</span> {entry.conf}%
                            </div>
                            <div className="nv-dim truncate">{entry.location}</div>
                          </div>
                        </li>
                      ))}
                    </ul>
                    <p className="mt-2 nv-cursor nv-dim">{dispatchLog.length ? '' : 'awaiting first detection'}</p>
                  </div>
                </div>
              </div>
            </aside>
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
};

export default SurveillancePage;
