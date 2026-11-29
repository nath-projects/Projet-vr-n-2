import {
  Activity,
  Camera,
  Hand,
  LogOut,
  RefreshCw,
  RotateCcw,
  SwitchCamera,
} from 'lucide-react';
import type {
  CameraPassthroughState,
  DemoOrbState,
  HandTrackingSource,
  HandVisualizationStyle,
  PerformanceTelemetry,
  SpatialSettings,
} from '../types/xr';

interface DemoModeHudProps {
  settings: SpatialSettings;
  cameraState: CameraPassthroughState;
  cameraError?: string;
  handSource: HandTrackingSource;
  handError?: string;
  telemetry: PerformanceTelemetry;
  orbState: DemoOrbState;
  onResetOrb: () => void;
  onRetryCamera: () => void;
  onFlipCamera: () => void;
  onUpdateSettings: (patch: Partial<SpatialSettings>) => void;
  onExitDemo: () => void;
}

export function DemoModeHud({
  settings,
  cameraState,
  cameraError,
  handSource,
  handError,
  telemetry,
  orbState,
  onResetOrb,
  onRetryCamera,
  onFlipCamera,
  onUpdateSettings,
  onExitDemo,
}: DemoModeHudProps) {
  const cameraIssue =
    cameraState === 'denied' ||
    cameraState === 'unavailable' ||
    cameraState === 'error';

  const orbStatusLabel = orbState.grabbed
    ? `Pinched (${orbState.grabbedBy === 'pointer' ? 'Pointer' : orbState.grabbedBy === 'left' ? 'Left Hand' : 'Right Hand'})`
    : orbState.hovered
      ? 'Hand Near Ring — Pinch to Grab'
      : 'Pinch the Ring to Move';

  return (
    <div className="pointer-events-none fixed inset-0 z-20 flex flex-col justify-between p-3 sm:p-4 safe-top safe-bottom">
      {/* Top Status & Exit Bar */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div
          data-ar-hud="true"
          className="pointer-events-auto flex flex-wrap items-center gap-3 rounded-xl border border-white/15 bg-neutral-950/82 px-3.5 py-2 text-xs text-neutral-100 shadow-lg"
        >
          <span className="font-semibold text-cyan-300 whitespace-nowrap">
            Front-Cam Hand Demo
          </span>
          <span aria-hidden="true" className="text-neutral-600">
            ·
          </span>
          <span className="text-neutral-300 whitespace-nowrap">
            {handSource === 'mediapipe-vision'
              ? `MP Hands (${telemetry.trackedHandsCount}/2)`
              : handSource === 'disabled'
                ? 'Hands Off'
                : 'Loading Hand Model...'}
          </span>
          <span aria-hidden="true" className="text-neutral-600">
            ·
          </span>
          <span
            data-testid="demo-orb-status"
            className={`font-medium whitespace-nowrap ${
              orbState.grabbed
                ? 'text-emerald-300'
                : orbState.hovered
                  ? 'text-cyan-200'
                  : 'text-neutral-300'
            }`}
          >
            {orbStatusLabel}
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
            data-testid="exit-demo-btn"
            onClick={onExitDemo}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-neutral-950/85 px-3.5 py-2 text-xs font-semibold text-white hover:bg-neutral-900 transition-colors"
          >
            <LogOut className="h-3.5 w-3.5" />
            Exit Demo
          </button>
        </div>
      </div>

      {/* Top-Left Live Telemetry */}
      <div className="mt-2 mb-auto flex flex-col items-start gap-2 pointer-events-none">
        {settings.showPerformanceHud && (
          <aside
            data-ar-hud="true"
            data-testid="demo-telemetry-panel"
            aria-label="Demo telemetry"
            className="pointer-events-auto w-60 sm:w-64 rounded-xl border border-white/12 bg-neutral-950/82 p-3 text-xs text-neutral-200 shadow-lg space-y-1.5"
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-1.5 mb-1">
              <span className="font-semibold text-white">Front-Cam Demo</span>
              <span className="font-mono text-cyan-300 tabular-nums">
                {telemetry.renderFps} fps
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-neutral-400">Hand Tracking</span>
              <span className="font-mono tabular-nums">
                {telemetry.handTrackingFps} fps ({telemetry.trackedHandsCount}/2)
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-neutral-400">Ring Position</span>
              <span className="font-mono tabular-nums">
                {orbState.position.x.toFixed(2)}, {orbState.position.y.toFixed(2)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-neutral-400">Pinch Grab</span>
              <span
                className={`font-mono ${
                  orbState.grabbed ? 'text-emerald-300' : 'text-neutral-300'
                }`}
              >
                {orbState.grabbed ? 'ACTIVE' : 'OPEN'}
              </span>
            </div>
          </aside>
        )}
      </div>

      {/* Bottom Stack: Camera Alert + Compact Demo Controls */}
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
                  Front PC Camera Unavailable
                </p>
                <p className="text-neutral-300 mt-0.5">
                  {cameraError ||
                    'Grant webcam permission so MediaPipe can track your hands and let you pinch the 3D ring.'}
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

        <div
          data-ar-hud="true"
          className="pointer-events-auto w-full max-w-2xl rounded-2xl border border-white/15 bg-neutral-950/88 p-3 shadow-2xl space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="reset-orb-btn"
                onClick={onResetOrb}
                className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-400 px-3.5 py-2 text-xs font-semibold text-neutral-950 hover:bg-cyan-300 transition-colors"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset Ring
              </button>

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
                aria-label="Switch camera"
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-neutral-900 px-3 py-2 text-xs font-medium text-neutral-200 hover:bg-neutral-800 transition-colors"
              >
                <SwitchCamera className="h-3.5 w-3.5" />
                Flip Cam
              </button>
            </div>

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

          <p className="text-center text-xs text-neutral-400 border-t border-white/10 pt-2">
            Show your hands to your PC front webcam, then pinch thumb + index finger over the
            glowing ring to grab &amp; move it in AR.
          </p>
        </div>
      </div>
    </div>
  );
}
