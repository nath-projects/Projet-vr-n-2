import type {
  CameraPassthroughState,
  DemoOrbState,
  HandTrackingSource,
  PerformanceTelemetry,
  SpatialSettings,
  StreamConnectionState,
  TrackedHandData,
  TrackingCapabilityMode,
} from '../types/xr';

export interface XREventMap {
  'settings:changed': SpatialSettings;
  'camera:state': {
    state: CameraPassthroughState;
    width: number;
    height: number;
    errorMessage?: string;
    deviceLabel?: string;
  };
  'session:state': {
    inXRSession: boolean;
    immersiveSupported: boolean;
    environmentBlendMode?: string;
    errorMessage?: string;
  };
  'spatial:tracking': {
    mode: TrackingCapabilityMode;
    isAnchored: boolean;
    surfaceDetected: boolean;
    anchorStatusText: string;
  };
  'stream:state': {
    state: StreamConnectionState;
    roomCode: string;
    peerPresent: boolean;
    errorMessage?: string;
  };
  'stream:track': {
    stream: MediaStream | null;
    width: number;
    height: number;
  };
  'stream:metadata': {
    width: number;
    height: number;
    fps: number;
    codec?: string;
  };
  'hands:source': {
    source: HandTrackingSource;
    errorMessage?: string;
  };
  'hands:landmarks': {
    hands: TrackedHandData[];
    trackingFps: number;
  };
  'telemetry:update': PerformanceTelemetry;
  'monitor:recenter': undefined;
  'monitor:place-on-surface': undefined;
  'demo:orb': DemoOrbState;
  'demo:reset-orb': undefined;
}

type Listener<T> = (payload: T) => void;

export class XREventBus {
  private listeners = new Map<keyof XREventMap, Set<Listener<never>>>();

  on<K extends keyof XREventMap>(
    event: K,
    listener: Listener<XREventMap[K]>
  ): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener as Listener<never>);
    return () => {
      set?.delete(listener as Listener<never>);
    };
  }

  emit<K extends keyof XREventMap>(event: K, payload: XREventMap[K]): void {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const listener of set) {
      (listener as Listener<XREventMap[K]>)(payload);
    }
  }

  clear(): void {
    this.listeners.clear();
  }
}
