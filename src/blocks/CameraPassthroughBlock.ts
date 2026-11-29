import type { CameraPassthroughState } from '../types/xr';
import type { XREventBus } from './EventBus';

export class CameraPassthroughBlock {
  private videoElement: HTMLVideoElement | null = null;
  private stream: MediaStream | null = null;
  private state: CameraPassthroughState = 'idle';
  private width = 0;
  private height = 0;
  private deviceLabel = '';
  private errorMessage = '';
  private preferredFacingMode: 'environment' | 'user' = 'environment';

  constructor(private bus: XREventBus) {}

  attachVideoElement(video: HTMLVideoElement | null): void {
    this.videoElement = video;
    if (video && this.stream) {
      video.srcObject = this.stream;
      void video.play().catch(() => {
        // Autoplay may wait for next user gesture on strict mobile browsers
      });
    }
  }

  getVideoElement(): HTMLVideoElement | null {
    return this.videoElement;
  }

  getState(): CameraPassthroughState {
    return this.state;
  }

  getStream(): MediaStream | null {
    return this.stream;
  }

  getFacingMode(): 'environment' | 'user' {
    return this.preferredFacingMode;
  }

  async start(facingMode: 'environment' | 'user' = this.preferredFacingMode): Promise<boolean> {
    this.preferredFacingMode = facingMode;
    this.emitState('initializing');

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      this.errorMessage =
        window.isSecureContext === false
          ? 'Camera access requires HTTPS on mobile devices.'
          : 'navigator.mediaDevices.getUserMedia is not available in this browser.';
      this.emitState('unavailable');
      return false;
    }

    this.stopStreamOnly();

    const constraintCandidates: MediaStreamConstraints[] = [
      {
        audio: false,
        video: {
          facingMode: { ideal: facingMode },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
          frameRate: { ideal: 60, max: 120 },
        },
      },
      {
        audio: false,
        video: {
          facingMode,
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      },
      {
        audio: false,
        video: true,
      },
    ];

    let acquiredStream: MediaStream | null = null;
    let lastError: unknown = null;

    for (const constraints of constraintCandidates) {
      try {
        acquiredStream = await navigator.mediaDevices.getUserMedia(constraints);
        break;
      } catch (err) {
        lastError = err;
        const name = err instanceof DOMException ? err.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          this.errorMessage =
            'Camera permission was denied. Allow rear camera access in browser settings.';
          this.emitState('denied');
          return false;
        }
      }
    }

    if (!acquiredStream) {
      const name = lastError instanceof DOMException ? lastError.name : '';
      if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        this.errorMessage = 'No physical camera device was found on this device.';
        this.emitState('unavailable');
      } else {
        this.errorMessage =
          lastError instanceof Error
            ? lastError.message
            : 'Failed to open smartphone rear camera.';
        this.emitState('error');
      }
      return false;
    }

    this.stream = acquiredStream;
    const track = acquiredStream.getVideoTracks()[0];
    const settings = track?.getSettings();
    this.deviceLabel = track?.label || (facingMode === 'environment' ? 'Rear Camera' : 'Front Camera');
    this.width = settings?.width ?? 0;
    this.height = settings?.height ?? 0;

    if (this.videoElement) {
      this.videoElement.srcObject = acquiredStream;
      this.videoElement.playsInline = true;
      this.videoElement.muted = true;
      await new Promise<void>((resolve) => {
        if (!this.videoElement) {
          resolve();
          return;
        }
        const onMeta = () => {
          this.width = this.videoElement?.videoWidth || this.width;
          this.height = this.videoElement?.videoHeight || this.height;
          this.videoElement?.removeEventListener('loadedmetadata', onMeta);
          resolve();
        };
        if (this.videoElement.readyState >= 1) {
          onMeta();
        } else {
          this.videoElement.addEventListener('loadedmetadata', onMeta);
          setTimeout(resolve, 1200);
        }
      });
      await this.videoElement.play().catch(() => {
        // Ignore if autoplay blocked before gesture
      });
    }

    this.errorMessage = '';
    this.emitState('streaming-getusermedia');
    return true;
  }

  /**
   * Called when WebXR immersive-ar owns native optical/video passthrough.
   * Stops redundant getUserMedia capture so Android ARCore does not conflict
   * with MediaDevices camera locks.
   */
  setNativeWebXRPassthroughActive(active: boolean): void {
    if (active) {
      this.stopStreamOnly();
      if (this.videoElement) {
        this.videoElement.srcObject = null;
      }
      this.errorMessage = '';
      this.emitState('webxr-native-passthrough');
    } else if (this.state === 'webxr-native-passthrough') {
      this.emitState('idle');
    }
  }

  async toggleFacingMode(): Promise<boolean> {
    const next = this.preferredFacingMode === 'environment' ? 'user' : 'environment';
    return this.start(next);
  }

  stop(): void {
    this.stopStreamOnly();
    if (this.videoElement) {
      this.videoElement.srcObject = null;
    }
    this.emitState('idle');
  }

  private stopStreamOnly(): void {
    if (!this.stream) return;
    for (const track of this.stream.getTracks()) {
      track.stop();
    }
    this.stream = null;
  }

  private emitState(next: CameraPassthroughState): void {
    this.state = next;
    this.bus.emit('camera:state', {
      state: this.state,
      width: this.width,
      height: this.height,
      deviceLabel: this.deviceLabel,
      errorMessage: this.errorMessage || undefined,
    });
  }
}
