import { useCallback, useEffect, useRef, useState } from 'react';
import { SettingsBlock } from './blocks/SettingsBlock';
import { XREngineManager } from './blocks/XREngineManager';
import type { StreamStatsSnapshot } from './blocks/PCStreamingBlock';
import { DemoModeHud } from './components/DemoModeHud';
import { DesktopCompanionView } from './components/DesktopCompanionView';
import { GuideModal } from './components/GuideModal';
import { ImmersiveARHud } from './components/ImmersiveARHud';
import { SetupView } from './components/SetupView';
import type {
  AppMode,
  CameraPassthroughState,
  CapabilityReport,
  DemoOrbState,
  HandTrackingSource,
  PerformanceTelemetry,
  SpatialSettings,
  StreamConnectionState,
  TrackingCapabilityMode,
} from './types/xr';
import { normalizeRoomCode } from './utils/signalingProtocol';

const INITIAL_TELEMETRY: PerformanceTelemetry = {
  renderFps: 0,
  displayHzEstimate: 60,
  incomingVideoFps: 0,
  videoWidth: 0,
  videoHeight: 0,
  estimatedLatencyMs: 0,
  bitrateMbps: 0,
  packetLossPercent: 0,
  handTrackingFps: 0,
  trackedHandsCount: 0,
  activeCodec: '—',
  connectionQuality: 'offline',
};

export function App() {
  const engineRef = useRef<XREngineManager | null>(null);
  if (!engineRef.current) {
    engineRef.current = new XREngineManager();
  }
  const engine = engineRef.current;

  const arStageRef = useRef<HTMLDivElement | null>(null);
  const arVideoRef = useRef<HTMLVideoElement | null>(null);
  const arCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [mode, setMode] = useState<AppMode>(() => {
    if (typeof window === 'undefined') return 'setup';
    const params = new URLSearchParams(window.location.search);
    if (params.get('mode') === 'desktop') return 'desktop';
    if (params.get('mode') === 'demo') return 'demo';
    if (params.get('autostart') === '1') return 'ar';
    return 'setup';
  });

  const [settings, setSettings] = useState<SpatialSettings>(() =>
    engine.settingsBlock.get()
  );
  const [capabilities, setCapabilities] = useState<CapabilityReport | null>(null);
  const capabilitiesRef = useRef<CapabilityReport | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);

  // Pairing & WebRTC state
  const [roomCodeInput, setRoomCodeInput] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    return normalizeRoomCode(
      new URLSearchParams(window.location.search).get('room') ?? ''
    );
  });
  const [activeRoomCode, setActiveRoomCode] = useState('');
  const [streamState, setStreamState] =
    useState<StreamConnectionState>('disconnected');
  const [peerPresent, setPeerPresent] = useState(false);
  const [streamError, setStreamError] = useState<string | undefined>(undefined);
  const [senderStats, setSenderStats] = useState<StreamStatsSnapshot>({
    fps: 0,
    width: 0,
    height: 0,
    rttMs: 0,
    bitrateMbps: 0,
    packetLossPercent: 0,
    codec: '—',
  });

  // Camera & Sensor preflight state
  const [cameraTestStatus, setCameraTestStatus] = useState<
    'untested' | 'testing' | 'granted' | 'denied' | 'unavailable'
  >('untested');
  const [cameraTestDetail, setCameraTestDetail] = useState('');
  const [motionPermissionState, setMotionPermissionState] = useState<
    'idle' | 'granted' | 'denied'
  >('idle');

  // Immersive AR & Demo live state
  const [cameraState, setCameraState] = useState<CameraPassthroughState>('idle');
  const [cameraError, setCameraError] = useState<string | undefined>(undefined);
  const [cameraFacing, setCameraFacing] = useState<'environment' | 'user'>('environment');
  const [trackingMode, setTrackingMode] =
    useState<TrackingCapabilityMode>('manual-3dof');
  const [anchorStatusText, setAnchorStatusText] = useState(
    'Manual 3DoF Touch Navigation'
  );
  const [surfaceDetected, setSurfaceDetected] = useState(false);
  const [handSource, setHandSource] =
    useState<HandTrackingSource>('initializing');
  const [handError, setHandError] = useState<string | undefined>(undefined);
  const [telemetry, setTelemetry] =
    useState<PerformanceTelemetry>(INITIAL_TELEMETRY);
  const [demoOrbState, setDemoOrbState] = useState<DemoOrbState>({
    grabbed: false,
    hovered: false,
    grabbedBy: null,
    position: { x: 0, y: 1.6, z: -0.56 },
  });

  // Subscribe to XR Block EventBus once
  useEffect(() => {
    const unsubs = [
      engine.bus.on('settings:changed', (s) => {
        setSettings(s);
        engine.requestSoftwareRenderStep();
      }),
      engine.bus.on('camera:state', ({ state, width, height, errorMessage }) => {
        setCameraState(state);
        setCameraError(errorMessage);
        setCameraFacing(engine.cameraPassthrough.getFacingMode());
        if (state === 'streaming-getusermedia' && width > 0) {
          setCameraTestStatus('granted');
          setCameraTestDetail(`Ready (${width}×${height})`);
        }
      }),
      engine.bus.on(
        'spatial:tracking',
        ({ mode: m, surfaceDetected: sd, anchorStatusText: txt }) => {
          setTrackingMode(m);
          setSurfaceDetected(sd);
          setAnchorStatusText(txt);
        }
      ),
      engine.bus.on('stream:state', (ev) => {
        setStreamState(ev.state);
        setActiveRoomCode(ev.roomCode);
        setPeerPresent(ev.peerPresent);
        setStreamError(ev.errorMessage);
      }),
      engine.bus.on('hands:source', ({ source, errorMessage }) => {
        setHandSource(source);
        setHandError(errorMessage);
      }),
      engine.bus.on('telemetry:update', (t) => {
        setTelemetry(t);
      }),
      engine.bus.on('demo:orb', (orb) => {
        setDemoOrbState(orb);
      }),
    ];

    void SettingsBlock.probeCapabilities().then((cap) => {
      capabilitiesRef.current = cap;
      setCapabilities(cap);
    });

    return () => {
      for (const u of unsubs) u();
    };
  }, [engine]);

  // Auto-join room from URL parameter (?room=XXXXXX) on first load
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const urlRoom = normalizeRoomCode(params.get('room') ?? '');
    if (urlRoom.length === 6 && params.get('mode') !== 'desktop') {
      void engine.pcStreaming.connectAndJoinRoom('viewer', urlRoom, 'Smartphone AR');
    }
  }, [engine]);

  // Poll outbound WebRTC stats when in Desktop Companion mode
  useEffect(() => {
    if (mode !== 'desktop') return;
    const id = window.setInterval(() => {
      setSenderStats(engine.pcStreaming.getLatestStats());
    }, 500);
    return () => clearInterval(id);
  }, [mode, engine]);

  // Manage AR/Demo mode body class and launch XR Engine when entering AR or Demo
  useEffect(() => {
    if (mode === 'ar' || mode === 'demo') {
      document.body.classList.add('ar-active');
      document.body.dataset.state = mode;
      let cancelled = false;
      const variant = mode;

      const bootAR = async () => {
        const cap =
          capabilitiesRef.current ?? (await SettingsBlock.probeCapabilities());
        if (cancelled) return;
        capabilitiesRef.current = cap;
        setCapabilities(cap);

        const canvas = arCanvasRef.current;
        const video = arVideoRef.current;
        const stage = arStageRef.current;
        if (!canvas || !video || !stage) return;

        await engine.enterARMode(canvas, video, stage, cap, variant);
      };

      void bootAR();
      return () => {
        cancelled = true;
        document.body.classList.remove('ar-active');
        void engine.exitARMode();
      };
    }

    document.body.classList.remove('ar-active');
    document.body.dataset.state = mode;
    return undefined;
  }, [mode, engine]);

  const handleUpdateSettings = useCallback(
    (patch: Partial<SpatialSettings>) => {
      engine.settingsBlock.update(patch);
    },
    [engine]
  );

  const handleTestCamera = useCallback(async () => {
    setCameraTestStatus('testing');
    setCameraTestDetail('Requesting camera permission...');
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraTestStatus('unavailable');
      setCameraTestDetail(
        window.isSecureContext
          ? 'Camera API unsupported in this browser.'
          : 'HTTPS required for camera access.'
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      const track = stream.getVideoTracks()[0];
      const s = track?.getSettings();
      const label = track?.label || 'Camera';
      for (const t of stream.getTracks()) t.stop();
      setCameraTestStatus('granted');
      setCameraTestDetail(
        `${label}${s?.width ? ` (${s.width}×${s.height})` : ''}`
      );
    } catch (err) {
      const name = err instanceof DOMException ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setCameraTestStatus('denied');
        setCameraTestDetail('Permission denied by user.');
      } else {
        setCameraTestStatus('unavailable');
        setCameraTestDetail(
          err instanceof Error ? err.message : 'No camera available.'
        );
      }
    }
  }, []);

  const handleRequestMotionPermission = useCallback(async () => {
    const granted = await engine.spatialTracking.enableDeviceOrientationFallback();
    setMotionPermissionState(granted ? 'granted' : 'denied');
  }, [engine]);

  const handleJoinRoom = useCallback(
    (code: string) => {
      const clean = normalizeRoomCode(code);
      setRoomCodeInput(clean);
      void engine.pcStreaming.connectAndJoinRoom('viewer', clean, 'Smartphone AR');
    },
    [engine]
  );

  const handleCreateViewerRoom = useCallback(() => {
    void engine.pcStreaming.connectAndCreateRoom('viewer', 'Smartphone AR');
  }, [engine]);

  const handleCreateSenderRoom = useCallback(() => {
    void engine.pcStreaming.connectAndCreateRoom('sender', 'Desktop PC');
  }, [engine]);

  const handleAttachCaptureStream = useCallback(
    async (stream: MediaStream | null) => {
      await engine.pcStreaming.attachLocalStream(stream);
    },
    [engine]
  );

  const handleSwitchMode = useCallback(
    (nextMode: AppMode) => {
      if (nextMode !== mode) {
        engine.pcStreaming.disconnect();
        setActiveRoomCode('');
        setMode(nextMode);
      }
    },
    [engine, mode]
  );

  return (
    <>
      {mode === 'setup' && (
        <SetupView
          settings={settings}
          capabilities={capabilities}
          roomCodeInput={roomCodeInput}
          activeRoomCode={activeRoomCode}
          streamState={streamState}
          peerPresent={peerPresent}
          streamError={streamError}
          cameraTestStatus={cameraTestStatus}
          cameraTestDetail={cameraTestDetail}
          motionPermissionState={motionPermissionState}
          onRoomCodeChange={setRoomCodeInput}
          onJoinRoom={handleJoinRoom}
          onCreateViewerRoom={handleCreateViewerRoom}
          onTestCamera={() => void handleTestCamera()}
          onRequestMotionPermission={() => void handleRequestMotionPermission()}
          onUpdateSettings={handleUpdateSettings}
          onStartAR={() => setMode('ar')}
          onStartDemo={() => setMode('demo')}
          onSwitchToDesktop={() => handleSwitchMode('desktop')}
          onOpenGuide={() => setGuideOpen(true)}
        />
      )}

      {mode === 'desktop' && (
        <DesktopCompanionView
          settings={settings}
          roomCode={activeRoomCode}
          streamState={streamState}
          peerPresent={peerPresent}
          streamError={streamError}
          senderStats={senderStats}
          displayMediaSupported={
            capabilities?.displayMediaAvailable ??
            Boolean(navigator.mediaDevices?.getDisplayMedia)
          }
          onCreateRoom={handleCreateSenderRoom}
          onAttachCaptureStream={handleAttachCaptureStream}
          onUpdateSettings={handleUpdateSettings}
          onSwitchToHeadset={() => handleSwitchMode('setup')}
          onSwitchToDemo={() => handleSwitchMode('demo')}
          onOpenGuide={() => setGuideOpen(true)}
        />
      )}

      {/* Immersive AR / Demo Stage: live camera passthrough + transparent WebGL canvas */}
      <div
        ref={arStageRef}
        data-testid="ar-stage"
        className={
          mode === 'ar' || mode === 'demo'
            ? 'fixed inset-0 z-10 overflow-hidden bg-black'
            : 'hidden'
        }
      >
        {/* Layer 0: Live physical smartphone rear-camera or PC front-camera passthrough */}
        <video
          ref={arVideoRef}
          playsInline
          muted
          autoPlay
          aria-label={
            mode === 'demo'
              ? 'Live PC front camera passthrough'
              : 'Live smartphone rear camera passthrough'
          }
          className={`fixed inset-0 z-0 h-full w-full object-cover ${
            cameraFacing === 'user' || mode === 'demo' ? '-scale-x-100' : ''
          }`}
        />

        {/* Layer 1: Transparent XR Blocks / Three.js WebGL overlay */}
        <canvas
          ref={arCanvasRef}
          data-testid="ar-webgl-canvas"
          className="fixed inset-0 z-10 h-full w-full bg-transparent block"
        />

        {/* Layer 2: Minimal unobtrusive floating controls */}
        {mode === 'ar' && (
          <ImmersiveARHud
            settings={settings}
            cameraState={cameraState}
            cameraError={cameraError}
            trackingMode={trackingMode}
            anchorStatusText={anchorStatusText}
            surfaceDetected={surfaceDetected}
            streamState={streamState}
            roomCode={activeRoomCode}
            handSource={handSource}
            handError={handError}
            telemetry={telemetry}
            onRecenter={() => engine.bus.emit('monitor:recenter', undefined)}
            onPlaceOnSurface={() =>
              engine.bus.emit('monitor:place-on-surface', undefined)
            }
            onRetryCamera={() => void engine.cameraPassthrough.start()}
            onFlipCamera={() => void engine.cameraPassthrough.toggleFacingMode()}
            onUpdateSettings={handleUpdateSettings}
            onExitAR={() => setMode('setup')}
          />
        )}

        {mode === 'demo' && (
          <DemoModeHud
            settings={settings}
            cameraState={cameraState}
            cameraError={cameraError}
            handSource={handSource}
            handError={handError}
            telemetry={telemetry}
            orbState={demoOrbState}
            onResetOrb={() => engine.bus.emit('demo:reset-orb', undefined)}
            onRetryCamera={() => void engine.cameraPassthrough.start('user')}
            onFlipCamera={() => void engine.cameraPassthrough.toggleFacingMode()}
            onUpdateSettings={handleUpdateSettings}
            onExitDemo={() => setMode('setup')}
          />
        )}
      </div>

      <GuideModal open={guideOpen} onClose={() => setGuideOpen(false)} />
    </>
  );
}

export default App;
