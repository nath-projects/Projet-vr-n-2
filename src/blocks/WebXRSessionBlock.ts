import * as THREE from 'three';
import * as xb from 'xrblocks';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { XREventBus } from './EventBus';

export class WebXRSessionBlock extends xb.Script {
  private envMapTexture: THREE.Texture | null = null;
  private immersiveSupported = false;
  private inXRSession = false;

  constructor(private bus: XREventBus) {
    super();
  }

  override init(): void {
    // 3-point studio lighting + procedural RoomEnvironment reflection map
    // so anodized monitor bezel and articulated 3D hand rigs look realistic over real camera feed.
    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 1.35);
    this.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff7ed, 1.65);
    keyLight.position.set(1.8, 2.6, 2.2);
    this.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.75);
    rimLight.position.set(-2.0, 1.2, -1.8);
    this.add(rimLight);

    const renderer = xb.core.renderer;
    if (renderer instanceof THREE.WebGLRenderer) {
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.08;
      renderer.setClearColor(0x000000, 0);

      const pmrem = new THREE.PMREMGenerator(renderer);
      const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
      this.envMapTexture = envRT.texture;
      xb.scene.environment = this.envMapTexture;
      pmrem.dispose();
    }

    this.immersiveSupported = Boolean(
      xb.core.webXRSessionManager?.isXRSupported()
    );
    this.emitSessionState();
  }

  override onXRSessionStarted(session: XRSession): void {
    this.inXRSession = true;
    const blendMode = session.environmentBlendMode;
    const renderer = xb.core.renderer;
    if (renderer instanceof THREE.WebGLRenderer) {
      // Preserve transparent alpha for real-world optical/video passthrough
      renderer.setClearColor(0x000000, 0);
    }
    this.emitSessionState(blendMode);
  }

  override onXRSessionEnded(): void {
    this.inXRSession = false;
    this.emitSessionState();
  }

  async startImmersiveARSession(): Promise<boolean> {
    const manager = xb.core.webXRSessionManager;
    if (!manager || !manager.isXRSupported()) {
      this.bus.emit('session:state', {
        inXRSession: false,
        immersiveSupported: false,
        errorMessage:
          'WebXR immersive-ar is unavailable on this browser; using live camera passthrough + Three.js overlay.',
      });
      return false;
    }

    if (manager.currentSession) {
      return true;
    }

    try {
      manager.startSession();
      return true;
    } catch (err) {
      this.bus.emit('session:state', {
        inXRSession: false,
        immersiveSupported: this.immersiveSupported,
        errorMessage:
          err instanceof Error ? err.message : 'Unable to start WebXR immersive-ar session.',
      });
      return false;
    }
  }

  async endImmersiveARSession(): Promise<void> {
    const manager = xb.core.webXRSessionManager;
    if (manager?.currentSession) {
      await manager.endSession().catch(() => {});
    }
  }

  isInXRSession(): boolean {
    return this.inXRSession;
  }

  isImmersiveSupported(): boolean {
    return this.immersiveSupported;
  }

  private emitSessionState(environmentBlendMode?: string): void {
    this.bus.emit('session:state', {
      inXRSession: this.inXRSession,
      immersiveSupported: this.immersiveSupported,
      environmentBlendMode,
    });
  }

  override dispose(): void {
    this.envMapTexture?.dispose();
    this.envMapTexture = null;
  }
}
