import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Hand,
  Monitor,
  Smartphone,
  Square,
  Video,
  Wifi,
} from 'lucide-react';
import type {
  CodecPreference,
  ResolutionPreset,
  SpatialSettings,
  StreamConnectionState,
  TargetFPS,
} from '../types/xr';
import type { StreamStatsSnapshot } from '../blocks/PCStreamingBlock';
import { getTargetDimensionsForPreset } from '../utils/spatialMath';
import { QrCodeDisplay } from './QrCodeDisplay';

interface DesktopCompanionViewProps {
  settings: SpatialSettings;
  roomCode: string;
  streamState: StreamConnectionState;
  peerPresent: boolean;
  streamError?: string;
  senderStats: StreamStatsSnapshot;
  displayMediaSupported: boolean;
  onCreateRoom: () => void;
  onAttachCaptureStream: (stream: MediaStream | null) => Promise<void>;
  onUpdateSettings: (patch: Partial<SpatialSettings>) => void;
  onSwitchToHeadset: () => void;
  onSwitchToDemo: () => void;
  onOpenGuide: () => void;
}

export function DesktopCompanionView({
  settings,
  roomCode,
  streamState,
  peerPresent,
  streamError,
  senderStats,
  displayMediaSupported,
  onCreateRoom,
  onAttachCaptureStream,
  onUpdateSettings,
  onSwitchToHeadset,
  onSwitchToDemo,
  onOpenGuide,
}: DesktopCompanionViewProps) {
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const [captureStream, setCaptureStream] = useState<MediaStream | null>(null);
  const [captureError, setCaptureError] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!roomCode) {
      onCreateRoom();
    }
  }, [roomCode, onCreateRoom]);

  useEffect(() => {
    const video = previewVideoRef.current;
    if (!video) return;
    video.srcObject = captureStream;
    if (captureStream) {
      void video.play().catch(() => {});
    }
  }, [captureStream]);

  // Clean up capture tracks if component unmounts
  useEffect(() => {
    return () => {
      if (captureStream) {
        for (const t of captureStream.getTracks()) t.stop();
      }
    };
  }, [captureStream]);

  const startScreenCapture = async () => {
    setCaptureError('');
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setCaptureError(
        'Screen capture (getDisplayMedia) is not supported on this device or browser.'
      );
      return;
    }

    const dims = getTargetDimensionsForPreset(settings.resolutionPreset);
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          frameRate: { ideal: settings.targetFps, max: 120 },
          width: { ideal: dims.width },
          height: { ideal: dims.height },
          cursor: 'always',
        } as MediaTrackConstraints,
        audio: false,
      });

      const track = stream.getVideoTracks()[0];
      if (track) {
        track.onended = () => {
          void stopScreenCapture();
        };
      }

      setCaptureStream(stream);
      await onAttachCaptureStream(stream);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Screen capture permission declined.';
      setCaptureError(msg);
    }
  };

  const stopScreenCapture = async () => {
    if (captureStream) {
      for (const track of captureStream.getTracks()) {
        track.stop();
      }
      setCaptureStream(null);
    }
    await onAttachCaptureStream(null);
  };

  const mobileLaunchUrl =
    typeof window !== 'undefined' && roomCode
      ? `${window.location.origin}/?room=${roomCode}&autostart=1`
      : '';

  const copyPairingUrl = async () => {
    if (!mobileLaunchUrl) return;
    try {
      await navigator.clipboard.writeText(mobileLaunchUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard restriction
    }
  };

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
              onClick={onSwitchToHeadset}
              className="inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-xs font-medium text-neutral-400 hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              <Smartphone className="h-3.5 w-3.5" />
              AR Headset (Phone)
            </button>
            <button
              type="button"
              aria-current="page"
              className="inline-flex items-center gap-2 rounded-md bg-neutral-800 px-3 py-1.5 text-xs font-medium text-white whitespace-nowrap shrink-0"
            >
              <Monitor className="h-3.5 w-3.5 text-cyan-400" />
              Desktop Sender (PC)
            </button>
            <button
              type="button"
              onClick={onSwitchToDemo}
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
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-white">
              Desktop Companion Screen Streamer
            </h1>
            <p className="text-sm text-neutral-400">
              Capture your real monitor or application window and stream directly over
              encrypted peer-to-peer WebRTC.
            </p>
          </div>

          {!captureStream ? (
            <button
              type="button"
              data-testid="start-screen-capture-btn"
              onClick={() => void startScreenCapture()}
              disabled={!displayMediaSupported}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-cyan-400 px-5 py-3 text-sm font-semibold text-neutral-950 hover:bg-cyan-300 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
            >
              <Video className="h-4 w-4" />
              Share PC Screen
            </button>
          ) : (
            <button
              type="button"
              data-testid="stop-screen-capture-btn"
              onClick={() => void stopScreenCapture()}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-red-500 px-5 py-3 text-sm font-semibold text-white hover:bg-red-400 transition-colors whitespace-nowrap shrink-0"
            >
              <Square className="h-4 w-4 fill-current" />
              Stop Streaming
            </button>
          )}
        </div>

        {captureError && (
          <div
            role="alert"
            className="rounded-xl border border-red-800/70 bg-red-950/40 px-4 py-3 text-sm text-red-200"
          >
            {captureError}
          </div>
        )}

        {streamError && (
          <div
            role="alert"
            className="rounded-xl border border-amber-800/70 bg-amber-950/40 px-4 py-3 text-sm text-amber-200"
          >
            {streamError}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: Live Capture Preview & Encoder Settings (7 cols) */}
          <div className="lg:col-span-7 space-y-6">
            <section className="rounded-2xl border border-neutral-800 bg-neutral-900/70 overflow-hidden">
              <div className="aspect-video w-full bg-neutral-950 relative flex items-center justify-center">
                <video
                  ref={previewVideoRef}
                  muted
                  playsInline
                  autoPlay
                  className={`h-full w-full object-contain ${
                    captureStream ? 'block' : 'hidden'
                  }`}
                />
                {!captureStream && (
                  <div className="text-center px-6 space-y-2">
                    <Monitor className="h-10 w-10 text-neutral-600 mx-auto" />
                    <p className="text-sm font-medium text-neutral-300">
                      No screen capture active
                    </p>
                    <p className="text-xs text-neutral-500 max-w-md">
                      Click Share PC Screen above to choose a monitor, browser tab, or
                      application window. Nothing leaves your local network when direct P2P
                      is available.
                    </p>
                  </div>
                )}
              </div>

              {/* Outbound Live Telemetry Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-neutral-800 border-t border-neutral-800 bg-neutral-900/90 text-xs">
                <div className="p-3.5">
                  <span className="block text-neutral-400">Outbound FPS</span>
                  <span className="mt-0.5 block font-mono text-base font-semibold text-white tabular-nums">
                    {senderStats.fps} fps
                  </span>
                </div>
                <div className="p-3.5">
                  <span className="block text-neutral-400">Resolution</span>
                  <span className="mt-0.5 block font-mono text-base font-semibold text-white tabular-nums">
                    {senderStats.width > 0
                      ? `${senderStats.width}×${senderStats.height}`
                      : '—'}
                  </span>
                </div>
                <div className="p-3.5">
                  <span className="block text-neutral-400">Bitrate / Codec</span>
                  <span className="mt-0.5 block font-mono text-base font-semibold text-white tabular-nums">
                    {senderStats.bitrateMbps} Mbps · {senderStats.codec}
                  </span>
                </div>
                <div className="p-3.5">
                  <span className="block text-neutral-400">RTT Latency</span>
                  <span className="mt-0.5 block font-mono text-base font-semibold text-cyan-300 tabular-nums">
                    {senderStats.rttMs > 0 ? `${senderStats.rttMs} ms` : '—'}
                  </span>
                </div>
              </div>
            </section>

            <section className="rounded-2xl border border-neutral-800 bg-neutral-900/70 p-5 space-y-4">
              <h2 className="text-sm font-semibold text-white">
                Encoder &amp; Frame Rate Controls
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs text-neutral-400 mb-1.5">
                    Target FPS
                  </label>
                  <div className="grid grid-cols-4 gap-1 rounded-xl bg-neutral-950 p-1 border border-neutral-800">
                    {([30, 60, 90, 120] as TargetFPS[]).map((fps) => (
                      <button
                        key={fps}
                        type="button"
                        onClick={() => onUpdateSettings({ targetFps: fps })}
                        className={`rounded-lg py-1.5 text-xs font-medium tabular-nums ${
                          settings.targetFps === fps
                            ? 'bg-cyan-400 text-neutral-950 font-semibold'
                            : 'text-neutral-400 hover:text-white'
                        }`}
                      >
                        {fps}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs text-neutral-400 mb-1.5">
                    Resolution
                  </label>
                  <select
                    value={settings.resolutionPreset}
                    onChange={(e) =>
                      onUpdateSettings({
                        resolutionPreset: e.target.value as ResolutionPreset,
                      })
                    }
                    className="w-full rounded-xl border border-neutral-800 bg-neutral-950 px-3 py-2 text-xs text-white focus:border-cyan-400 focus:outline-none"
                  >
                    <option value="1080p">1080p (1920×1080)</option>
                    <option value="1440p">1440p (2560×1440)</option>
                    <option value="4k">4K (3840×2160)</option>
                    <option value="native">Native Display</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs text-neutral-400 mb-1.5">
                    Hardware Codec
                  </label>
                  <select
                    value={settings.codecPreference}
                    onChange={(e) =>
                      onUpdateSettings({
                        codecPreference: e.target.value as CodecPreference,
                      })
                    }
                    className="w-full rounded-xl border border-neutral-800 bg-neutral-950 px-3 py-2 text-xs text-white focus:border-cyan-400 focus:outline-none"
                  >
                    <option value="auto">Auto</option>
                    <option value="H264">H.264 Hardware</option>
                    <option value="VP9">VP9</option>
                    <option value="AV1">AV1</option>
                  </select>
                </div>
              </div>
            </section>
          </div>

          {/* Right: Pairing QR Code & Connection Status (5 cols) */}
          <div className="lg:col-span-5">
            <section className="rounded-2xl border border-neutral-800 bg-neutral-900/70 p-6 space-y-5 text-center">
              <div className="flex items-center justify-between text-left">
                <h2 className="text-base font-semibold text-white flex items-center gap-2">
                  <Wifi className="h-4 w-4 text-cyan-400" />
                  Smartphone Pairing
                </h2>
                <span className="text-xs font-mono text-neutral-300">
                  {streamState === 'connected'
                    ? 'AR Headset Connected'
                    : peerPresent
                      ? 'Peer Joined · Negotiating'
                      : 'Awaiting Phone'}
                </span>
              </div>

              <div className="rounded-xl border border-neutral-800 bg-neutral-950 py-4 px-5">
                <span className="block text-xs text-neutral-400">Pairing Code</span>
                <span
                  data-testid="desktop-room-code"
                  className="mt-1 block font-mono text-3xl font-bold tracking-[0.22em] text-cyan-300 tabular-nums"
                >
                  {roomCode || '......'}
                </span>
              </div>

              <div className="flex justify-center">
                <QrCodeDisplay
                  value={mobileLaunchUrl}
                  size={180}
                  label="Scan with smartphone camera to launch AR"
                />
              </div>

              {mobileLaunchUrl && (
                <div className="flex items-center gap-2 rounded-xl border border-neutral-800 bg-neutral-950 p-2 text-left">
                  <span className="flex-1 truncate font-mono text-xs text-neutral-400 px-1.5">
                    {mobileLaunchUrl}
                  </span>
                  <button
                    type="button"
                    onClick={() => void copyPairingUrl()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-neutral-800 px-3 py-1.5 text-xs font-medium text-neutral-100 hover:bg-neutral-700 transition-colors shrink-0"
                  >
                    {copied ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-cyan-400" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Copy URL
                      </>
                    )}
                  </button>
                </div>
              )}
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}
