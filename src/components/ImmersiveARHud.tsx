import { useState } from 'react';
import {
  Activity,
  Anchor,
  Camera,
  ChevronDown,
  ChevronUp,
  Crosshair,
  Hand,
  LogOut,
  RefreshCw,
  SlidersHorizontal,
  SwitchCamera,
} from 'lucide-react';
import type {
  CameraPassthroughState,
  HandTrackingSource,
  HandVisualizationStyle,
  PerformanceTelemetry,
  SpatialSettings,
  StreamConnectionState,
  TargetFPS,
  TrackingCapabilityMode,
} from '../types/xr';

interface ImmersiveARHudProps {
  settings: SpatialSettings;
  cameraState: CameraPassthroughState;
  cameraError?: string;
  trackingMode: TrackingCapabilityMode;
  anchorStatusText: string;
  surfaceDetected: boolean;
  streamState: StreamConnectionState;
  roomCode: string;
  handSource: HandTrackingSource;
  handError?: string;
  telemetry: PerformanceTelemetry;
  onRecenter: () => void;
  onPlaceOnSurface: () => void;
  onRetryCamera: () => void;
  onFlipCamera: () => void;
  onUpdateSettings: (patch: Partial<SpatialSettings>) => void;
  onExitAR: () => void;
}

export function ImmersiveARHud({
  settings,
  cameraState,
  cameraError,
  trackingMode,
  anchorStatusText,
  surfaceDetected,
  streamState,
  roomCode,
  handSource,
  handError,
  telemetry,
  onRecenter,
  onPlaceOnSurface,
  onRetryCamera,
  onFlipCamera,
  onUpdateSettings,
  onExitAR,
}: ImmersiveARHudProps) {
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [showQualityPanel, setShowQualityPanel] = useState(false);

  const cameraIssue =
    cameraState === 'denied' ||
    cameraState === 'unavailable' ||
    cameraState === 'error';

  const trackingShortLabel =
    trackingMode === 'webxr-spatial-anchors'
      ? 'WebXR 6DoF · Anchored'
      : trackingMode === 'webxr-local-floor'
        ? 'WebXR 6DoF · Local Floor'
        : trackingMode === 'device-orientation'
          ? '3DoF Gyro Fallback'
          : 'Manual 3DoF';

  const streamBadgeText =
    streamState === 'connected'
      ? `PC Live · ${telemetry.incomingVideoFps} fps`
      : roomCode
        ? `Room ${roomCode} · ${streamState}`
        : 'PC Not Paired';

  return (
    <div className="pointer-events-none fixed inset-0 z-20 flex flex-col justify-between p-3 sm:p-4 safe-top safe-bottom">
      {/* Top Minimal Status & Actions Bar */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div
          data-ar-hud="true"
          className="pointer-events-auto flex flex-wrap items-center gap-3 rounded-xl border border-white/15 bg-neutral-950/80 px-3.5 py-2 text-xs text-neutral-100 shadow-lg"
        >
          <span
            title={anchorStatusText}
            className="font-medium text-cyan-300 whitespace-nowrap"
          >
            {trackingShortLabel}
          </span>
          <span aria-hidden="true" className="text-neutral-600">
            ·
          </span>
          <span className="font-mono text-neutral-200 tabular-nums whitespace-nowrap">
            {streamBadgeText}
          </span>
          <span aria-hidden="true" className="text-neutral-600">
            ·
          </span>
          <span className="text-neutral-300 whitespace-nowrap">
            {handSource === 'webxr-hands'
              ? `XR Hands (${telemetry.trackedHandsCount})`
              : handSource === 'mediapipe-vision'
                ? `MP Hands (${telemetry.trackedHandsCount})`
                : handSource === 'disabled'
                  ? 'Hands Off'
                  : 'Hands Initializing'}
          </span>
        </div>

        <div
          data-ar-hud="true"
          className="pointer-events-auto flex items-center gap-2"
        >
          <button
            type="button"
            onClick={() =>
              onUpdateSettings({ showPerformanceHud: !settings.showPerformanceHud })
            }
            aria-pressed={settings.showPerformanceHud}
            aria-label="Toggle performance statistics"
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium transition-colors ${
              settings.showPerformanceHud
                ? 'border-cyan-400/60 bg-cyan-950/80 text-cyan-200'
                : 'border-white/15 bg-neutral-950/80 text-neutral-200 hover:bg-neutral-900'
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
            Stats
          </button>

          <button
            type="button"
            data-testid="exit-ar-btn"
            onClick={onExitAR}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-neutral-950/85 px-3.5 py-2 text-xs font-semibold text-white hover:bg-neutral-900 transition-colors"
          >
            <LogOut className="h-3.5 w-3.5" />
            Exit AR
          </button>
        </div>
      </div>

      {/* Top-Left Live Performance Telemetry Drawer */}
      <div className="mt-2 mb-auto flex flex-col items-start gap-2 pointer-events-none">
        {settings.showPerformanceHud && (
          <aside
            data-ar-hud="true"
            data-testid="ar-telemetry-panel"
            aria-label="Live performance telemetry"
            className="pointer-events-auto w-60 sm:w-64 rounded-xl border border-white/12 bg-neutral-950/82 p-3 text-xs text-neutral-200 shadow-lg space-y-1.5"
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-1.5 mb-1">
              <span className="font-semibold text-white">Live Telemetry</span>
              <span className="font-mono uppercase text-cyan-300">
                {telemetry.connectionQuality}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-neutral-400">Render / Display</span>
              <span className="font-mono tabular-nums">
                {telemetry.renderFps} fps / {telemetry.displayHzEstimate} Hz
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-neutral-400">Incoming Video</span>
              <span className="font-mono tabular-nums">
                {telemetry.incomingVideoFps} fps ·{' '}
                {telemetry.videoWidth > 0
                  ? `${telemetry.videoWidth}×${telemetry.videoHeight}`
                  : 'Standby'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-neutral-400">Latency / Bitrate</span>
              <span className="font-mono tabular-nums">
                {telemetry.estimatedLatencyMs} ms · {telemetry.bitrateMbps} Mbps
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-neutral-400">Hand Tracking</span>
              <span className="font-mono tabular-nums">
                {telemetry.handTrackingFps} fps ({telemetry.trackedHandsCount}/2)
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-neutral-400">Tracking Space</span>
              <span className="font-mono text-right truncate max-w-[130px]">
                {trackingMode}
              </span>
            </div>
          </aside>
        )}
      </div>

      {/* Bottom Stack: Camera/Hand Alerts + Collapsible Control Dock */}
      <div className="flex flex-col items-center gap-2">
        {cameraIssue && (
          <div
            data-ar-hud="true"
            role="alert"
            className="pointer-events-auto w-full max-w-2xl flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-neutral-950/90 px-3.5 py-2.5 text-xs text-amber-100 shadow-xl"
          >
            <div className="flex items-start gap-2.5 min-w-0 flex-1">
              <Camera className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="font-semibold text-white">
                  Real Camera Passthrough Unavailable
                </p>
                <p className="text-neutral-300 mt-0.5">
                  {cameraError ||
                    'Grant rear camera permission to view your physical room behind the virtual monitor.'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onRetryCamera}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-400 px-3 py-1.5 text-xs font-semibold text-neutral-950 hover:bg-amber-300 transition-colors shrink-0"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Retry Camera
            </button>
          </div>
        )}

        {handError && settings.handTrackingEnabled && (
          <div
            data-ar-hud="true"
            className="pointer-events-auto max-w-md rounded-xl border border-white/10 bg-neutral-950/85 px-3 py-2 text-xs text-neutral-300"
          >
            Hand tracking note: {handError}
          </div>
        )}

        <div className="flex flex-col items-center w-full">
        <button
          type="button"
          data-ar-hud="true"
          onClick={() => setDockCollapsed((prev) => !prev)}
          aria-expanded={!dockCollapsed}
          className="pointer-events-auto mb-1.5 inline-flex items-center gap-1.5 rounded-t-xl border border-b-0 border-white/15 bg-neutral-950/85 px-4 py-1 text-xs font-medium text-neutral-200 hover:text-white"
        >
          {dockCollapsed ? (
            <>
              <ChevronUp className="h-3.5 w-3.5" />
              Show Controls
            </>
          ) : (
            <>
              <ChevronDown className="h-3.5 w-3.5" />
              Hide Controls
            </>
          )}
        </button>

        {!dockCollapsed && (
          <div
            data-ar-hud="true"
            className="pointer-events-auto w-full max-w-4xl rounded-2xl border border-white/15 bg-neutral-950/88 p-3.5 shadow-2xl space-y-3"
          >
            {/* Primary Action Strip */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="recenter-monitor-btn"
                  onClick={onRecenter}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-400 px-3.5 py-2 text-xs font-semibold text-neutral-950 hover:bg-cyan-300 transition-colors"
                >
                  <Crosshair className="h-3.5 w-3.5" />
                  Recenter
                </button>

                {surfaceDetected && (
                  <button
                    type="button"
                    onClick={onPlaceOnSurface}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-400/50 bg-cyan-950/70 px-3 py-2 text-xs font-medium text-cyan-200 hover:bg-cyan-900/70 transition-colors"
                  >
                    <Anchor className="h-3.5 w-3.5" />
                    Anchor Surface
                  </button>
                )}

                <button
                  type="button"
                  onClick={() =>
                    onUpdateSettings({
                      handTrackingEnabled: !settings.handTrackingEnabled,
                    })
                  }
                  aria-pressed={settings.handTrackingEnabled}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium transition-colors ${
                    settings.handTrackingEnabled
                      ? 'border-white/20 bg-neutral-800 text-white'
                      : 'border-white/10 bg-neutral-900 text-neutral-400'
                  }`}
                >
                  <Hand className="h-3.5 w-3.5" />
                  {settings.handTrackingEnabled ? 'Hands On' : 'Hands Off'}
                </button>

                <button
                  type="button"
                  onClick={onFlipCamera}
                  aria-label="Switch rear or front camera"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-neutral-900 px-3 py-2 text-xs font-medium text-neutral-200 hover:bg-neutral-800 transition-colors"
                >
                  <SwitchCamera className="h-3.5 w-3.5" />
                  Camera
                </button>

                <button
                  type="button"
                  onClick={() => setShowQualityPanel((p) => !p)}
                  aria-expanded={showQualityPanel}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-neutral-900 px-3 py-2 text-xs font-medium text-neutral-200 hover:bg-neutral-800 transition-colors"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  Stream &amp; Rig
                </button>
              </div>

              {/* Hand Rig Style Segmented Control */}
              <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-neutral-900 p-1">
                {(['realistic', 'holographic', 'wireframe'] as HandVisualizationStyle[]).map(
                  (style) => (
                    <button
                      key={style}
                      type="button"
                      onClick={() => onUpdateSettings({ handVisualization: style })}
                      className={`rounded-lg px-2.5 py-1 text-xs font-medium capitalize transition-colors ${
                        settings.handVisualization === style
                          ? 'bg-neutral-100 text-neutral-950'
                          : 'text-neutral-400 hover:text-white'
                      }`}
                    >
                      {style === 'holographic'
                        ? 'Holo'
                        : style === 'wireframe'
                          ? 'Wire'
                          : 'Real'}
                    </button>
                  )
                )}
              </div>
            </div>

            {/* Sliders for Monitor Size, Distance, Curvature */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1 border-t border-white/10">
              <label className="flex items-center gap-2.5 text-xs text-neutral-300">
                <span className="w-16 shrink-0">Width</span>
                <input
                  type="range"
                  aria-label="Monitor width meters"
                  min={0.9}
                  max={4.2}
                  step={0.1}
                  value={settings.monitorWidthMeters}
                  onChange={(e) =>
                    onUpdateSettings({
                      monitorWidthMeters: Number(e.target.value),
                    })
                  }
                  className="ar-slider flex-1"
                />
                <span className="w-11 text-right font-mono tabular-nums text-white">
                  {settings.monitorWidthMeters.toFixed(1)}m
                </span>
              </label>

              <label className="flex items-center gap-2.5 text-xs text-neutral-300">
                <span className="w-16 shrink-0">Distance</span>
                <input
                  type="range"
                  aria-label="Monitor distance meters"
                  min={0.9}
                  max={4.5}
                  step={0.1}
                  value={settings.monitorDistanceMeters}
                  onChange={(e) =>
                    onUpdateSettings({
                      monitorDistanceMeters: Number(e.target.value),
                    })
                  }
                  className="ar-slider flex-1"
                />
                <span className="w-11 text-right font-mono tabular-nums text-white">
                  {settings.monitorDistanceMeters.toFixed(1)}m
                </span>
              </label>

              <label className="flex items-center gap-2.5 text-xs text-neutral-300">
                <span className="w-16 shrink-0">Curve</span>
                <input
                  type="range"
                  aria-label="Monitor curvature"
                  min={0}
                  max={1}
                  step={0.05}
                  value={settings.monitorCurvature}
                  onChange={(e) =>
                    onUpdateSettings({
                      monitorCurvature: Number(e.target.value),
                    })
                  }
                  className="ar-slider flex-1"
                />
                <span className="w-11 text-right font-mono tabular-nums text-white">
                  {Math.round(settings.monitorCurvature * 100)}%
                </span>
              </label>
            </div>

            {/* Expandable Streaming Quality Row */}
            {showQualityPanel && (
              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/10 text-xs">
                <div className="flex items-center gap-2">
                  <span className="text-neutral-400">Target FPS:</span>
                  {([30, 60, 90, 120] as TargetFPS[]).map((fps) => (
                    <button
                      key={fps}
                      type="button"
                      onClick={() => onUpdateSettings({ targetFps: fps })}
                      className={`rounded-lg px-2.5 py-1 font-mono tabular-nums ${
                        settings.targetFps === fps
                          ? 'bg-cyan-400 text-neutral-950 font-semibold'
                          : 'bg-neutral-900 text-neutral-300 hover:text-white'
                      }`}
                    >
                      {fps}
                    </button>
                  ))}
                </div>

                <span className="text-neutral-400">
                  Drag monitor to move · Pinch with 2 fingers to resize
                </span>
              </div>
            )}
          </div>
        )}
        </div>
      </div>
    </div>
  );
}
