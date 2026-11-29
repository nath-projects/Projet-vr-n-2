import type { CapabilityReport, SpatialSettings } from '../types/xr';
import { detectSoftwareWebGL } from '../utils/spatialMath';
import type { XREventBus } from './EventBus';

const STORAGE_KEY = 'spatialdeck_settings_v1';

export const DEFAULT_SETTINGS: SpatialSettings = {
  targetFps: 120,
  resolutionPreset: '1440p',
  codecPreference: 'auto',
  maxBitrateMbps: 35,
  adaptiveBitrate: true,
  handTrackingEnabled: true,
  handVisualization: 'realistic',
  monitorWidthMeters: 2.2,
  monitorDistanceMeters: 1.9,
  monitorCurvature: 0.35,
  monitorElevationMeters: 0.0,
  showPerformanceHud: true,
  turnServerUrl: '',
  turnUsername: '',
  turnCredential: '',
};

export class SettingsBlock {
  private settings: SpatialSettings;

  constructor(private bus: XREventBus) {
    this.settings = this.loadFromStorage();
  }

  get(): SpatialSettings {
    return { ...this.settings };
  }

  update(patch: Partial<SpatialSettings>): SpatialSettings {
    this.settings = { ...this.settings, ...patch };
    this.saveToStorage();
    this.bus.emit('settings:changed', this.get());
    return this.get();
  }

  reset(): SpatialSettings {
    this.settings = { ...DEFAULT_SETTINGS };
    this.saveToStorage();
    this.bus.emit('settings:changed', this.get());
    return this.get();
  }

  private loadFromStorage(): SpatialSettings {
    if (typeof window === 'undefined') return { ...DEFAULT_SETTINGS };
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return { ...DEFAULT_SETTINGS };
      const parsed = JSON.parse(raw) as Partial<SpatialSettings>;
      return { ...DEFAULT_SETTINGS, ...parsed };
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  private saveToStorage(): void {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.settings));
    } catch {
      // Ignore storage quota errors in private browsing
    }
  }

  static async probeCapabilities(): Promise<CapabilityReport> {
    const secureContext = typeof window !== 'undefined' ? window.isSecureContext : false;
    const cameraApiAvailable =
      typeof navigator !== 'undefined' &&
      Boolean(navigator.mediaDevices?.getUserMedia);
    const displayMediaAvailable =
      typeof navigator !== 'undefined' &&
      Boolean(navigator.mediaDevices?.getDisplayMedia);
    const webxrAvailable =
      typeof navigator !== 'undefined' && 'xr' in navigator && Boolean(navigator.xr);

    let immersiveArSupported = false;
    if (webxrAvailable && navigator.xr) {
      try {
        immersiveArSupported = await navigator.xr.isSessionSupported('immersive-ar');
      } catch {
        immersiveArSupported = false;
      }
    }

    const deviceOrientationAvailable =
      typeof window !== 'undefined' && 'DeviceOrientationEvent' in window;
    const requiresIOSMotionPermission =
      deviceOrientationAvailable &&
      typeof (
        DeviceOrientationEvent as unknown as {
          requestPermission?: () => Promise<PermissionState>;
        }
      ).requestPermission === 'function';

    const webgpuAvailable =
      typeof navigator !== 'undefined' && 'gpu' in navigator;

    let webgl2Available = false;
    if (typeof document !== 'undefined') {
      const testCanvas = document.createElement('canvas');
      const gl2 = testCanvas.getContext('webgl2');
      webgl2Available = Boolean(gl2);
      gl2?.getExtension('WEBGL_lose_context')?.loseContext();
    }

    const isSoftwareGl = detectSoftwareWebGL();
    const maxRefreshRateHint = await SettingsBlock.estimateRefreshRate();

    return {
      secureContext,
      cameraApiAvailable,
      displayMediaAvailable,
      webxrAvailable,
      immersiveArSupported,
      deviceOrientationAvailable,
      requiresIOSMotionPermission,
      webgpuAvailable,
      webgl2Available,
      isSoftwareGl,
      maxRefreshRateHint,
    };
  }

  private static estimateRefreshRate(): Promise<number> {
    if (typeof window === 'undefined' || typeof requestAnimationFrame === 'undefined') {
      return Promise.resolve(60);
    }
    return new Promise((resolve) => {
      const timestamps: number[] = [];
      let frames = 0;
      const sample = (now: number) => {
        timestamps.push(now);
        frames++;
        if (frames < 12) {
          requestAnimationFrame(sample);
          return;
        }
        const deltas: number[] = [];
        for (let i = 1; i < timestamps.length; i++) {
          const dt = timestamps[i] - timestamps[i - 1];
          if (dt > 2 && dt < 100) deltas.push(dt);
        }
        if (!deltas.length) {
          resolve(60);
          return;
        }
        deltas.sort((a, b) => a - b);
        const medianMs = deltas[Math.floor(deltas.length / 2)];
        const hz = Math.round(1000 / medianMs);
        if (hz >= 110) resolve(120);
        else if (hz >= 82) resolve(90);
        else resolve(60);
      };
      requestAnimationFrame(sample);
    });
  }
}
