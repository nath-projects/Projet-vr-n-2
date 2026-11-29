import * as THREE from 'three';
import * as xb from 'xrblocks';
import type { CapabilityReport } from '../types/xr';
import { CameraPassthroughBlock } from './CameraPassthroughBlock';
import { XREventBus } from './EventBus';
import { HandRigBlock } from './HandRigBlock';
import { HandTrackingBlock } from './HandTrackingBlock';
import { InteractionBlock } from './InteractionBlock';
import { PCStreamingBlock } from './PCStreamingBlock';
import { PerformanceMonitorBlock } from './PerformanceMonitorBlock';
import { PinchOrbBlock } from './PinchOrbBlock';
import { SettingsBlock } from './SettingsBlock';
import { SpatialTrackingBlock } from './SpatialTrackingBlock';
import { VirtualMonitorBlock } from './VirtualMonitorBlock';
import { WebXRSessionBlock } from './WebXRSessionBlock';

export class XREngineManager {
  readonly bus = new XREventBus();
  readonly settingsBlock = new SettingsBlock(this.bus);
  readonly cameraPassthrough = new CameraPassthroughBlock(this.bus);
  readonly pcStreaming: PCStreamingBlock;
  readonly sessionBlock = new WebXRSessionBlock(this.bus);
  readonly spatialTracking = new SpatialTrackingBlock(this.bus);
  readonly virtualMonitor: VirtualMonitorBlock;
  readonly pinchOrb: PinchOrbBlock;
  readonly handTracking: HandTrackingBlock;
  readonly handRig: HandRigBlock;
  readonly interaction: InteractionBlock;
  readonly performanceMonitor: PerformanceMonitorBlock;

  private initialized = false;
  private initializingPromise: Promise<void> | null = null;
  private isSoftwareGl = false;
  private softwarePaceTimer: number | null = null;
  private frameCounterScript: xb.Script;

  constructor() {
    const initial = this.settingsBlock.get();
    this.pcStreaming = new PCStreamingBlock(this.bus, initial);
    this.virtualMonitor = new VirtualMonitorBlock(
      this.bus,
      this.spatialTracking,
      initial
    );
    this.pinchOrb = new PinchOrbBlock(this.bus);
    this.handTracking = new HandTrackingBlock(
      this.bus,
      this.cameraPassthrough,
      initial.handTrackingEnabled
    );
    this.handRig = new HandRigBlock(this.bus, initial.handVisualization);
    this.interaction = new InteractionBlock(
      this.bus,
      this.settingsBlock,
      this.spatialTracking,
      this.virtualMonitor,
      this.pinchOrb
    );
    this.performanceMonitor = new PerformanceMonitorBlock(
      this.bus,
      this.pcStreaming,
      this.handTracking,
      initial
    );

    const perf = this.performanceMonitor;
    this.frameCounterScript = new (class extends xb.Script {
      override update(): void {
        perf.recordRenderFrame();
      }
    })();

    this.bus.on('settings:changed', (s) => {
      this.pcStreaming.updateSettings(s);
    });

    this.bus.on('session:state', ({ inXRSession }) => {
      if (inXRSession) {
        this.cameraPassthrough.setNativeWebXRPassthroughActive(true);
      }
    });
  }

  async ensureEngineInitialized(
    canvas: HTMLCanvasElement,
    capabilities: CapabilityReport
  ): Promise<void> {
    this.isSoftwareGl = capabilities.isSoftwareGl;
    this.performanceMonitor.setDisplayHzEstimate(capabilities.maxRefreshRateHint);

    if (this.initialized) return;
    if (this.initializingPromise) return this.initializingPromise;

    this.initializingPromise = (async () => {
      const options = new xb.Options();
      options.canvas = canvas;
      options.antialias = !capabilities.isSoftwareGl;
      options.enableSimulator = false; // Real camera passthrough only, never simulated room
      options.xrButton.enabled = false;
      options.xrSessionMode = 'immersive-ar';
      options.referenceSpaceType = 'local-floor';
      options.reticles.enabled = false;
      options.framebufferScaleFactor = capabilities.isSoftwareGl ? 1 : 'native';
      options.enableHands();
      options.world.enableAnchors();
      options.webxrOptionalFeatures = Array.from(
        new Set([
          ...options.webxrOptionalFeatures,
          'local-floor',
          'bounded-floor',
          'anchors',
          'hit-test',
          'hand-tracking',
          'camera-access',
          'plane-detection',
        ])
      );

      xb.add(
        this.sessionBlock,
        this.spatialTracking,
        this.virtualMonitor,
        this.pinchOrb,
        this.handTracking,
        this.handRig,
        this.interaction,
        this.frameCounterScript
      );

      await xb.init(options);

      if (xb.core.renderer instanceof THREE.WebGLRenderer) {
        xb.core.renderer.setPixelRatio(
          capabilities.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2)
        );
        xb.core.renderer.setClearColor(0x000000, 0);
      }

      this.initialized = true;
    })();

    return this.initializingPromise;
  }

  private arGeneration = 0;

  async enterARMode(
    canvas: HTMLCanvasElement,
    videoEl: HTMLVideoElement,
    touchEl: HTMLElement,
    capabilities: CapabilityReport,
    variant: 'ar' | 'demo' = 'ar'
  ): Promise<{ startedWebXR: boolean; cameraReady: boolean }> {
    const token = ++this.arGeneration;
    await this.ensureEngineInitialized(canvas, capabilities);
    if (token !== this.arGeneration) {
      return { startedWebXR: false, cameraReady: false };
    }

    const isDemo = variant === 'demo';
    this.virtualMonitor.setActive(!isDemo);
    this.pinchOrb.setActive(isDemo);
    this.spatialTracking.setDemoStaticCamera(isDemo);
    this.interaction.setDemoMode(isDemo);

    if (isDemo && !this.settingsBlock.get().handTrackingEnabled) {
      this.settingsBlock.update({ handTrackingEnabled: true });
    }

    this.cameraPassthrough.attachVideoElement(videoEl);
    this.interaction.attachTouchElement(touchEl);
    this.performanceMonitor.start();

    if (this.isSoftwareGl) {
      xb.core.pause();
      this.startSoftwareWebGLPacing();
    } else {
      xb.core.resume();
    }

    let startedWebXR = false;
    if (!isDemo && capabilities.immersiveArSupported) {
      startedWebXR = await this.sessionBlock.startImmersiveARSession();
      if (token !== this.arGeneration) {
        return { startedWebXR: false, cameraReady: false };
      }
    }

    let cameraReady = false;
    if (!startedWebXR) {
      const facing: 'environment' | 'user' = isDemo ? 'user' : 'environment';
      cameraReady = await this.cameraPassthrough.start(facing);
      if (token !== this.arGeneration) {
        this.cameraPassthrough.stop();
        return { startedWebXR: false, cameraReady: false };
      }
      if (!isDemo) {
        await this.spatialTracking.enableDeviceOrientationFallback();
      }
    } else {
      cameraReady = true;
    }

    if (isDemo) {
      this.pinchOrb.resetPositionImmediate();
    } else {
      this.virtualMonitor.recenterImmediate();
    }

    if (this.isSoftwareGl) {
      xb.core.stepFrame(16.67);
    }

    return { startedWebXR, cameraReady };
  }

  async exitARMode(): Promise<void> {
    this.arGeneration++;
    this.stopSoftwareWebGLPacing();
    this.performanceMonitor.stop();
    this.interaction.detachTouchElement();
    this.interaction.setDemoMode(false);
    this.spatialTracking.setDemoStaticCamera(false);
    this.spatialTracking.stopDeviceOrientation();
    this.pinchOrb.setActive(false);
    await this.sessionBlock.endImmersiveARSession();
    this.cameraPassthrough.stop();
    if (this.initialized) {
      xb.core.pause();
    }
  }

  requestSoftwareRenderStep(): void {
    if (this.initialized && this.isSoftwareGl) {
      xb.core.stepFrame(16.67);
    }
  }

  private startSoftwareWebGLPacing(): void {
    this.stopSoftwareWebGLPacing();
    if (!this.initialized) return;

    const afterDraw = (cb: () => void) => {
      const renderer = xb.core.renderer;
      if (!(renderer instanceof THREE.WebGLRenderer)) {
        this.softwarePaceTimer = window.setTimeout(cb, 100);
        return;
      }
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (typeof gl.fenceSync === 'function') {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          const status = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
          if (status === gl.UNSIGNALED) {
            this.softwarePaceTimer = window.setTimeout(poll, 10);
          } else {
            if (sync) gl.deleteSync(sync);
            this.softwarePaceTimer = window.setTimeout(cb, 120);
          }
        };
        this.softwarePaceTimer = window.setTimeout(poll, 10);
      } else {
        this.softwarePaceTimer = window.setTimeout(cb, 120);
      }
    };

    const tick = () => {
      if (this.softwarePaceTimer === null) return;
      xb.core.stepFrame(120);
      afterDraw(tick);
    };

    this.softwarePaceTimer = window.setTimeout(tick, 30);
  }

  private stopSoftwareWebGLPacing(): void {
    if (this.softwarePaceTimer !== null) {
      clearTimeout(this.softwarePaceTimer);
      this.softwarePaceTimer = null;
    }
  }

  dispose(): void {
    this.stopSoftwareWebGLPacing();
    this.performanceMonitor.dispose();
    this.pcStreaming.dispose();
    this.cameraPassthrough.stop();
    this.bus.clear();
  }
}
