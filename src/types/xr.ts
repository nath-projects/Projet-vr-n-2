export type AppMode = 'setup' | 'desktop' | 'ar' | 'demo';

export interface DemoOrbState {
  grabbed: boolean;
  hovered: boolean;
  grabbedBy: 'left' | 'right' | 'pointer' | null;
  position: Landmark3D;
}

export type HandVisualizationStyle = 'realistic' | 'holographic' | 'wireframe';

export type TargetFPS = 30 | 60 | 90 | 120;

export type ResolutionPreset = '1080p' | '1440p' | '4k' | 'native';

export type CodecPreference = 'auto' | 'H264' | 'VP9' | 'AV1';

export type TrackingCapabilityMode =
  | 'webxr-spatial-anchors'
  | 'webxr-local-floor'
  | 'device-orientation'
  | 'manual-3dof';

export type CameraPassthroughState =
  | 'idle'
  | 'initializing'
  | 'streaming-getusermedia'
  | 'streaming-webxr-raw'
  | 'webxr-native-passthrough'
  | 'denied'
  | 'unavailable'
  | 'error';

export type StreamConnectionState =
  | 'disconnected'
  | 'connecting-signaling'
  | 'waiting-peer'
  | 'negotiating'
  | 'connected'
  | 'reconnecting'
  | 'error';

export type HandTrackingSource =
  | 'disabled'
  | 'initializing'
  | 'webxr-hands'
  | 'mediapipe-vision'
  | 'unavailable'
  | 'error';

export type ConnectionQuality = 'excellent' | 'good' | 'fair' | 'poor' | 'offline';

export interface SpatialSettings {
  targetFps: TargetFPS;
  resolutionPreset: ResolutionPreset;
  codecPreference: CodecPreference;
  maxBitrateMbps: number;
  adaptiveBitrate: boolean;
  handTrackingEnabled: boolean;
  handVisualization: HandVisualizationStyle;
  monitorWidthMeters: number;
  monitorDistanceMeters: number;
  monitorCurvature: number;
  monitorElevationMeters: number;
  showPerformanceHud: boolean;
  turnServerUrl: string;
  turnUsername: string;
  turnCredential: string;
}

export interface PerformanceTelemetry {
  renderFps: number;
  displayHzEstimate: number;
  incomingVideoFps: number;
  videoWidth: number;
  videoHeight: number;
  estimatedLatencyMs: number;
  bitrateMbps: number;
  packetLossPercent: number;
  handTrackingFps: number;
  trackedHandsCount: number;
  activeCodec: string;
  connectionQuality: ConnectionQuality;
}

export interface Landmark3D {
  x: number;
  y: number;
  z: number;
}

export interface TrackedHandData {
  handedness: 'left' | 'right';
  source: 'webxr' | 'mediapipe';
  landmarks: Landmark3D[];
  isPinching: boolean;
  pinchStrength: number;
  pinchPoint: Landmark3D;
  confidence: number;
}

export interface CapabilityReport {
  secureContext: boolean;
  cameraApiAvailable: boolean;
  displayMediaAvailable: boolean;
  webxrAvailable: boolean;
  immersiveArSupported: boolean;
  deviceOrientationAvailable: boolean;
  requiresIOSMotionPermission: boolean;
  webgpuAvailable: boolean;
  webgl2Available: boolean;
  isSoftwareGl: boolean;
  maxRefreshRateHint: number;
}

export type PeerRole = 'sender' | 'viewer';

export type SignalingMessage =
  | {
      type: 'room:create';
      role: PeerRole;
      roomCode?: string;
      deviceLabel?: string;
    }
  | {
      type: 'room:join';
      role: PeerRole;
      roomCode: string;
      deviceLabel?: string;
    }
  | {
      type: 'room:created';
      roomCode: string;
      peerId: string;
    }
  | {
      type: 'room:joined';
      roomCode: string;
      peerId: string;
      peerPresent: boolean;
    }
  | {
      type: 'peer:joined';
      peerId: string;
      role: PeerRole;
      deviceLabel?: string;
    }
  | {
      type: 'peer:left';
      peerId: string;
      role: PeerRole;
    }
  | {
      type: 'webrtc:offer';
      sdp: RTCSessionDescriptionInit;
    }
  | {
      type: 'webrtc:answer';
      sdp: RTCSessionDescriptionInit;
    }
  | {
      type: 'webrtc:ice';
      candidate: RTCIceCandidateInit;
    }
  | {
      type: 'stream:metadata';
      width: number;
      height: number;
      fps: number;
      codec?: string;
    }
  | {
      type: 'error';
      code: string;
      message: string;
    };
