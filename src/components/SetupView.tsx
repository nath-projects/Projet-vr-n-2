import { useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Compass,
  Hand,
  Monitor,
  Play,
  QrCode,
  RefreshCw,
  ShieldAlert,
  Smartphone,
  Wifi,
} from 'lucide-react';
import type {
  CapabilityReport,
  CodecPreference,
  HandVisualizationStyle,
  ResolutionPreset,
  SpatialSettings,
  StreamConnectionState,
  TargetFPS,
} from '../types/xr';
import { normalizeRoomCode } from '../utils/signalingProtocol';
import { QrCodeDisplay } from './QrCodeDisplay';

interface SetupViewProps {
  settings: SpatialSettings;
  capabilities: CapabilityReport | null;
  roomCodeInput: string;
  activeRoomCode: string;
  streamState: StreamConnectionState;
  peerPresent: boolean;
  streamError?: string;
  cameraTestStatus: 'untested' | 'testing' | 'granted' | 'denied' | 'unavailable';
  cameraTestDetail: string;
  motionPermissionState: 'idle' | 'granted' | 'denied';
  onRoomCodeChange: (code: string) => void;
  onJoinRoom: (code: string) => void;
  onCreateViewerRoom: () => void;
  onTestCamera: () => void;
  onRequestMotionPermission: () => void;
  onUpdateSettings: (patch: Partial<SpatialSettings>) => void;
  onStartAR: () => void;
  onStartDemo: () => void;
  onSwitchToDesktop: () => void;
  onOpenGuide: () => void;
}

export function SetupView({
  settings,
  capabilities,
  roomCodeInput,
  activeRoomCode,
  streamState,
  peerPresent,
  streamError,
  cameraTestStatus,
  cameraTestDetail,
  motionPermissionState,
  onRoomCodeChange,
  onJoinRoom,
  onCreateViewerRoom,
  onTestCamera,
  onRequestMotionPermission,
  onUpdateSettings,
  onStartAR,
  onStartDemo,
  onSwitchToDesktop,
  onOpenGuide,
}: SetupViewProps) {
  const [showNetworkAdvanced, setShowNetworkAdvanced] = useState(false);

  const effectiveRoom = activeRoomCode || normalizeRoomCode(roomCodeInput);
  const mobileLaunchUrl =
    typeof window !== 'undefined' && effectiveRoom.length === 6
      ? `${window.location.origin}/?room=${effectiveRoom}&autostart=1`
      : '';

  const streamLabel =
    streamState === 'connected'
      ? 'Video stream connected'
      : streamState === 'negotiating'
        ? 'Negotiating WebRTC P2P...'
        : streamState === 'waiting-peer'
          ? peerPresent
            ? 'PC paired'
            : 'Waiting for PC sender'
          : streamState === 'connecting-signaling'
            ? 'Connecting signaling...'
            : streamState === 'error'
              ? streamError || 'Connection error'
              : 'Not paired yet';

  return (
    <div className="min-h-full bg-neutral-950 text-neutral-100 flex flex-col">
      {/* 3-Zone Top Bar */}
      <header className="border-b border-neutral-800/80 px-4 sm:px-8 py-4">
        <div className="mx-auto max-w-6xl flex flex-wrap items-center justify-between gap-4">
          <span className="text-lg font-semibold tracking-tight text-white whitespace-nowrap shrink-0">
            SpatialDeck WebXR
          </span>

          <nav
            aria-label="Workspace mode"
            className="flex flex-wrap items-center gap-1 rounded-lg bg-neutral-900 p-1 border border-neutral-800"
          >
            <button
              type="button"
              aria-current="page"
              className="inline-flex items-center gap-2 rounded-md bg-neutral-800 px-3 py-1.5 text-xs font-medium text-white whitespace-nowrap shrink-0"
            >
              <Smartphone className="h-3.5 w-3.5 text-cyan-400" />
              AR Headset (Phone)
            </button>
            <button
              type="button"
              onClick={onSwitchToDesktop}
              className="inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-xs font-medium text-neutral-400 hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              <Monitor className="h-3.5 w-3.5" />
              Desktop Sender (PC)
            </button>
            <button
              type="button"
              onClick={onStartDemo}
              className="inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-xs font-medium text-neutral-400 hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              <Hand className="h-3.5 w-3.5" />
              Demo (Front Cam)
            </button>
          </nav>

          <button
            type="button"
            onClick={onOpenGuide}
            className="text-xs font-medium text-neutral-300 hover:text-white underline-offset-4 hover:underline whitespace-nowrap shrink-0"
          >
            Setup &amp; HTTPS Guide
          </button>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 sm:px-8 py-6 sm:py-8 space-y-6">
        {/* Hero Intro */}
        <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-2">
          <div className="space-y-1.5 max-w-2xl">
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-white">
              Transform your smartphone into an AR PC monitor
            </h1>
            <p className="text-sm text-neutral-400">
              Live rear-camera room passthrough · Real-time WebRTC screen streaming ·
              WebXR spatial anchoring · Articulated 3D hand tracking
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              data-testid="start-demo-btn"
              onClick={onStartDemo}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-cyan-400/50 bg-cyan-950/50 px-5 py-3.5 text-sm font-semibold text-cyan-200 hover:bg-cyan-900/60 transition-colors whitespace-nowrap shrink-0"
            >
              <Hand className="h-4 w-4" />
              Front-Cam Hand Demo
            </button>
            <button
              type="button"
              data-testid="start-ar-btn"
              onClick={onStartAR}
              className="inline-flex items-center justify-center gap-2.5 rounded-xl bg-cyan-400 px-6 py-3.5 text-sm font-semibold text-neutral-950 hover:bg-cyan-300 transition-colors whitespace-nowrap shrink-0 shadow-lg shadow-cyan-950/40"
            >
              <Play className="h-4 w-4 fill-current" />
              Start AR Experience
            </button>
          </div>
        </section>

        {capabilities && !capabilities.secureContext && (
          <div
            role="alert"
            className="flex items-start gap-3 rounded-xl border border-amber-800/70 bg-amber-950/40 p-4 text-sm text-amber-200"
          >
            <ShieldAlert className="h-5 w-5 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-medium text-amber-100">
                HTTPS Required for Mobile Camera &amp; WebXR
              </p>
              <p className="text-xs text-amber-300/90 mt-0.5">
                This page is running in a non-secure origin. Access via HTTPS or{' '}
                <code className="font-mono">localhost</code> for camera passthrough,
                motion sensors, and WebXR sessions.
              </p>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: PC Pairing & Permissions (5 cols) */}
          <div className="lg:col-span-5 space-y-6">
            <section className="rounded-2xl border border-neutral-800 bg-neutral-900/70 p-5 space-y-5">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-white flex items-center gap-2">
                  <Wifi className="h-4 w-4 text-cyan-400" />
                  Pair with Desktop PC
                </h2>
                <span className="text-xs font-mono text-neutral-400 tabular-nums">
                  {streamLabel}
                </span>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  onJoinRoom(roomCodeInput);
                }}
                className="space-y-3"
              >
                <label
                  htmlFor="room-code-input"
                  className="block text-xs font-medium text-neutral-400"
                >
                  Enter 6-character code shown on your PC
                </label>
                <div className="flex gap-2">
                  <input
                    id="room-code-input"
                    type="text"
                    maxLength={6}
                    value={roomCodeInput}
                    onChange={(e) => onRoomCodeChange(normalizeRoomCode(e.target.value))}
                    placeholder="E.G. K7M4PX"
                    className="min-w-0 flex-1 rounded-xl border border-neutral-700 bg-neutral-950 px-3.5 py-2.5 font-mono text-base tracking-widest text-white uppercase placeholder:text-neutral-600 focus:border-cyan-400 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={normalizeRoomCode(roomCodeInput).length !== 6}
                    className="rounded-xl bg-neutral-100 px-4 py-2.5 text-sm font-medium text-neutral-950 hover:bg-white disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
                  >
                    Connect
                  </button>
                </div>
              </form>

              <div className="flex items-center justify-between pt-1 border-t border-neutral-800">
                <span className="text-xs text-neutral-400">
                  Or host a pairing room from this phone:
                </span>
                <button
                  type="button"
                  onClick={onCreateViewerRoom}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-cyan-400 hover:text-cyan-300"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Generate Code
                </button>
              </div>

              {mobileLaunchUrl ? (
                <div className="flex flex-col items-center justify-center rounded-xl border border-neutral-800 bg-neutral-950/60 p-4 gap-3">
                  <QrCodeDisplay
                    value={mobileLaunchUrl}
                    size={148}
                    label={`Room ${effectiveRoom} · Scan to open AR directly`}
                  />
                </div>
              ) : (
                <div className="flex items-center gap-3 rounded-xl border border-dashed border-neutral-800 bg-neutral-950/40 p-4 text-xs text-neutral-400">
                  <QrCode className="h-5 w-5 text-neutral-500 shrink-0" />
                  <span>
                    Open <strong className="text-neutral-200">Desktop Sender</strong> on
                    your PC to generate a pairing QR code, or click Generate Code above.
                  </span>
                </div>
              )}
            </section>

            {/* Hardware Pre-Flight Checks */}
            <section className="rounded-2xl border border-neutral-800 bg-neutral-900/70 p-5 space-y-4">
              <h2 className="text-base font-semibold text-white">
                Device &amp; Sensor Readiness
              </h2>

              <div className="space-y-3 text-sm">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <Camera className="h-4 w-4 text-neutral-400 shrink-0" />
                    <div>
                      <p className="font-medium text-neutral-200">Rear Camera</p>
                      <p className="text-xs text-neutral-400">
                        {cameraTestDetail || 'Required for real-room passthrough'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onTestCamera}
                    className="rounded-lg border border-neutral-700 bg-neutral-800 px-3 py-1.5 text-xs font-medium text-neutral-100 hover:bg-neutral-700 transition-colors whitespace-nowrap shrink-0"
                  >
                    {cameraTestStatus === 'testing'
                      ? 'Testing...'
                      : cameraTestStatus === 'granted'
                        ? 'Camera Ready'
                        : 'Test Camera'}
                  </button>
                </div>

                <div className="flex items-center justify-between gap-3 pt-3 border-t border-neutral-800/80">
                  <div className="flex items-center gap-2.5">
                    <Compass className="h-4 w-4 text-neutral-400 shrink-0" />
                    <div>
                      <p className="font-medium text-neutral-200">Spatial Tracking</p>
                      <p className="text-xs text-neutral-400">
                        {capabilities?.immersiveArSupported
                          ? 'WebXR immersive-ar 6DoF supported'
                          : 'WebXR unavailable · 3DoF orientation + passthrough'}
                      </p>
                    </div>
                  </div>
                  {capabilities?.requiresIOSMotionPermission ? (
                    <button
                      type="button"
                      onClick={onRequestMotionPermission}
                      className="rounded-lg border border-neutral-700 bg-neutral-800 px-3 py-1.5 text-xs font-medium text-neutral-100 hover:bg-neutral-700 transition-colors whitespace-nowrap shrink-0"
                    >
                      {motionPermissionState === 'granted'
                        ? 'Motion Granted'
                        : 'Enable Motion'}
                    </button>
                  ) : (
                    <span className="text-xs font-mono text-neutral-400 tabular-nums">
                      {capabilities?.immersiveArSupported ? '6DoF' : '3DoF'}
                    </span>
                  )}
                </div>

                <div className="flex items-center justify-between gap-3 pt-3 border-t border-neutral-800/80">
                  <div className="flex items-center gap-2.5">
                    <CheckCircle2 className="h-4 w-4 text-neutral-400 shrink-0" />
                    <div>
                      <p className="font-medium text-neutral-200">
                        Display Refresh Rate
                      </p>
                      <p className="text-xs text-neutral-400">
                        Measured browser compositor cadence
                      </p>
                    </div>
                  </div>
                  <span className="text-xs font-mono text-cyan-300 tabular-nums">
                    {capabilities ? `${capabilities.maxRefreshRateHint} Hz` : 'Probing...'}
                  </span>
                </div>
              </div>
            </section>
          </div>

          {/* Right Column: Streaming, Hand Tracking & Monitor Config (7 cols) */}
          <div className="lg:col-span-7 space-y-6">
            <section className="rounded-2xl border border-neutral-800 bg-neutral-900/70 p-5 space-y-5">
              <h2 className="text-base font-semibold text-white">
                Streaming &amp; Encoder Preferences
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-neutral-400 mb-2">
                    Target Frame Rate
                  </label>
                  <div className="grid grid-cols-4 gap-1.5 rounded-xl bg-neutral-950 p-1 border border-neutral-800">
                    {([30, 60, 90, 120] as TargetFPS[]).map((fps) => (
                      <button
                        key={fps}
                        type="button"
                        onClick={() => onUpdateSettings({ targetFps: fps })}
                        className={`rounded-lg py-1.5 text-xs font-medium tabular-nums transition-colors ${
                          settings.targetFps === fps
                            ? 'bg-cyan-400 text-neutral-950 font-semibold'
                            : 'text-neutral-400 hover:text-white'
                        }`}
                      >
                        {fps} FPS
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-neutral-400 mb-2">
                    Resolution Cap
                  </label>
                  <div className="grid grid-cols-4 gap-1.5 rounded-xl bg-neutral-950 p-1 border border-neutral-800">
                    {(['1080p', '1440p', '4k', 'native'] as ResolutionPreset[]).map(
                      (preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => onUpdateSettings({ resolutionPreset: preset })}
                          className={`rounded-lg py-1.5 text-xs font-medium uppercase transition-colors ${
                            settings.resolutionPreset === preset
                              ? 'bg-neutral-100 text-neutral-950 font-semibold'
                              : 'text-neutral-400 hover:text-white'
                          }`}
                        >
                          {preset}
                        </button>
                      )
                    )}
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="codec-select"
                    className="block text-xs font-medium text-neutral-400 mb-2"
                  >
                    Video Codec Priority
                  </label>
                  <select
                    id="codec-select"
                    value={settings.codecPreference}
                    onChange={(e) =>
                      onUpdateSettings({
                        codecPreference: e.target.value as CodecPreference,
                      })
                    }
                    className="w-full rounded-xl border border-neutral-800 bg-neutral-950 px-3 py-2 text-sm text-white focus:border-cyan-400 focus:outline-none"
                  >
                    <option value="auto">Auto (Best Hardware Codec)</option>
                    <option value="H264">H.264 (Lowest Hardware Latency)</option>
                    <option value="VP9">VP9 (Sharp Text &amp; High Efficiency)</option>
                    <option value="AV1">AV1 (Ultra High Compression)</option>
                  </select>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-2">
                    <label
                      htmlFor="bitrate-slider"
                      className="text-xs font-medium text-neutral-400"
                    >
                      Max Bitrate Ceiling
                    </label>
                    <span className="text-xs font-mono text-cyan-300 tabular-nums">
                      {settings.maxBitrateMbps} Mbps
                    </span>
                  </div>
                  <input
                    id="bitrate-slider"
                    type="range"
                    min={8}
                    max={80}
                    step={2}
                    value={settings.maxBitrateMbps}
                    onChange={(e) =>
                      onUpdateSettings({ maxBitrateMbps: Number(e.target.value) })
                    }
                    className="ar-slider w-full mt-2"
                  />
                </div>
              </div>

              {/* Optional TURN configuration */}
              <div className="pt-2 border-t border-neutral-800/80">
                <button
                  type="button"
                  onClick={() => setShowNetworkAdvanced((prev) => !prev)}
                  className="text-xs font-medium text-neutral-400 hover:text-white"
                >
                  {showNetworkAdvanced
                    ? '▾ Hide STUN / TURN Relay Settings'
                    : '▸ Configure Custom TURN Relay (Optional)'}
                </button>
                {showNetworkAdvanced && (
                  <div className="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <input
                      type="text"
                      value={settings.turnServerUrl}
                      onChange={(e) =>
                        onUpdateSettings({ turnServerUrl: e.target.value })
                      }
                      placeholder="turn:your-turn-server:3478"
                      aria-label="TURN Server URL"
                      className="rounded-lg border border-neutral-800 bg-neutral-950 px-3 py-2 text-xs font-mono text-white placeholder:text-neutral-600 focus:border-cyan-400 focus:outline-none"
                    />
                    <input
                      type="text"
                      value={settings.turnUsername}
                      onChange={(e) =>
                        onUpdateSettings({ turnUsername: e.target.value })
                      }
                      placeholder="TURN Username"
                      aria-label="TURN Username"
                      className="rounded-lg border border-neutral-800 bg-neutral-950 px-3 py-2 text-xs text-white placeholder:text-neutral-600 focus:border-cyan-400 focus:outline-none"
                    />
                    <input
                      type="password"
                      value={settings.turnCredential}
                      onChange={(e) =>
                        onUpdateSettings({ turnCredential: e.target.value })
                      }
                      placeholder="TURN Credential"
                      aria-label="TURN Credential"
                      className="rounded-lg border border-neutral-800 bg-neutral-950 px-3 py-2 text-xs text-white placeholder:text-neutral-600 focus:border-cyan-400 focus:outline-none"
                    />
                  </div>
                )}
              </div>
            </section>

            {/* Virtual Monitor & 3D Hand Tracking */}
            <section className="rounded-2xl border border-neutral-800 bg-neutral-900/70 p-5 space-y-5">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-white flex items-center gap-2">
                  <Hand className="h-4 w-4 text-cyan-400" />
                  3D Hand Tracking &amp; Monitor Geometry
                </h2>
                <label className="inline-flex items-center gap-2 text-xs font-medium text-neutral-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.handTrackingEnabled}
                    onChange={(e) =>
                      onUpdateSettings({ handTrackingEnabled: e.target.checked })
                    }
                    className="h-4 w-4 rounded border-neutral-700 bg-neutral-950 accent-cyan-400"
                  />
                  Enable 21-Landmark Hand Rig
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label
                      htmlFor="setup-width-slider"
                      className="text-xs text-neutral-400"
                    >
                      Screen Width
                    </label>
                    <span className="text-xs font-mono text-white tabular-nums">
                      {settings.monitorWidthMeters.toFixed(2)} m
                    </span>
                  </div>
                  <input
                    id="setup-width-slider"
                    type="range"
                    min={0.9}
                    max={4.2}
                    step={0.1}
                    value={settings.monitorWidthMeters}
                    onChange={(e) =>
                      onUpdateSettings({
                        monitorWidthMeters: Number(e.target.value),
                      })
                    }
                    className="ar-slider w-full"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label
                      htmlFor="setup-dist-slider"
                      className="text-xs text-neutral-400"
                    >
                      Distance
                    </label>
                    <span className="text-xs font-mono text-white tabular-nums">
                      {settings.monitorDistanceMeters.toFixed(2)} m
                    </span>
                  </div>
                  <input
                    id="setup-dist-slider"
                    type="range"
                    min={0.9}
                    max={4.5}
                    step={0.1}
                    value={settings.monitorDistanceMeters}
                    onChange={(e) =>
                      onUpdateSettings({
                        monitorDistanceMeters: Number(e.target.value),
                      })
                    }
                    className="ar-slider w-full"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label
                      htmlFor="setup-curve-slider"
                      className="text-xs text-neutral-400"
                    >
                      Curvature
                    </label>
                    <span className="text-xs font-mono text-white tabular-nums">
                      {Math.round(settings.monitorCurvature * 100)}%
                    </span>
                  </div>
                  <input
                    id="setup-curve-slider"
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={settings.monitorCurvature}
                    onChange={(e) =>
                      onUpdateSettings({
                        monitorCurvature: Number(e.target.value),
                      })
                    }
                    className="ar-slider w-full"
                  />
                </div>
              </div>

              <div>
                <span className="block text-xs font-medium text-neutral-400 mb-2">
                  3D Hand Rig Visualization
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'realistic', label: 'Realistic Articulated' },
                      { id: 'holographic', label: 'Holographic Mesh' },
                      { id: 'wireframe', label: 'Technical Wireframe' },
                    ] as Array<{ id: HandVisualizationStyle; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() =>
                        onUpdateSettings({ handVisualization: opt.id })
                      }
                      className={`rounded-xl border px-3 py-2 text-xs font-medium transition-colors ${
                        settings.handVisualization === opt.id
                          ? 'border-cyan-400/70 bg-cyan-950/40 text-cyan-200'
                          : 'border-neutral-800 bg-neutral-950 text-neutral-400 hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}
