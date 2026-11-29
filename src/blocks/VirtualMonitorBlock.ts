import * as THREE from 'three';
import * as xb from 'xrblocks';
import type { SpatialSettings, StreamConnectionState } from '../types/xr';
import {
  buildCurvedMonitorMeshData,
  evaluateMonitorSurfacePoint,
} from '../utils/spatialMath';
import type { XREventBus } from './EventBus';
import type { SpatialTrackingBlock } from './SpatialTrackingBlock';

export class VirtualMonitorBlock extends xb.Script {
  private monitorGroup = new THREE.Group();
  private screenMesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private bezelGroup = new THREE.Group();
  private topBezelMesh: THREE.Mesh;
  private bottomBezelMesh: THREE.Mesh;
  private leftBezelMesh: THREE.Mesh;
  private rightBezelMesh: THREE.Mesh;
  private rearSpineMesh: THREE.Mesh;
  private cornerHandles: THREE.Mesh[] = [];

  private bezelMaterial: THREE.MeshStandardMaterial;
  private accentHandleMaterial: THREE.MeshStandardMaterial;

  private streamVideoEl: HTMLVideoElement;
  private videoTexture: THREE.VideoTexture | null = null;
  private standbyCanvas: HTMLCanvasElement;
  private standbyTexture: THREE.CanvasTexture;
  private hasActiveStream = false;
  private streamAspectRatio = 16 / 9;

  private targetPosition = new THREE.Vector3(0, 1.5, -1.9);
  private targetQuaternion = new THREE.Quaternion();
  private currentWidth: number;
  private currentDistance: number;
  private currentCurvature: number;
  private currentElevation: number;
  private targetWidth: number;
  private targetDistance: number;
  private targetCurvature: number;
  private targetElevation: number;
  private lastMeshSignature = '';

  private currentRoomCode = '';
  private currentStreamState: StreamConnectionState = 'disconnected';

  // Reusable scratch objects (zero per-frame allocations)
  private readonly scratchForward = new THREE.Vector3();
  private readonly scratchPos = new THREE.Vector3();
  private readonly scratchLookMat = new THREE.Matrix4();
  private readonly scratchUp = new THREE.Vector3(0, 1, 0);

  constructor(
    private bus: XREventBus,
    private spatialTracking: SpatialTrackingBlock,
    initialSettings: SpatialSettings
  ) {
    super();

    this.currentWidth = initialSettings.monitorWidthMeters;
    this.targetWidth = initialSettings.monitorWidthMeters;
    this.currentDistance = initialSettings.monitorDistanceMeters;
    this.targetDistance = initialSettings.monitorDistanceMeters;
    this.currentCurvature = initialSettings.monitorCurvature;
    this.targetCurvature = initialSettings.monitorCurvature;
    this.currentElevation = initialSettings.monitorElevationMeters;
    this.targetElevation = initialSettings.monitorElevationMeters;

    // Hidden low-latency HTMLVideoElement receiving the remote PC WebRTC MediaStream
    this.streamVideoEl = document.createElement('video');
    this.streamVideoEl.playsInline = true;
    this.streamVideoEl.muted = true;
    this.streamVideoEl.autoplay = true;

    // Crisp procedural standby screen texture when awaiting PC stream
    this.standbyCanvas = document.createElement('canvas');
    this.standbyCanvas.width = 1280;
    this.standbyCanvas.height = 720;
    this.standbyTexture = new THREE.CanvasTexture(this.standbyCanvas);
    this.standbyTexture.colorSpace = THREE.SRGBColorSpace;
    this.standbyTexture.minFilter = THREE.LinearFilter;
    this.standbyTexture.magFilter = THREE.LinearFilter;
    this.redrawStandbyCanvas();

    const screenGeo = new THREE.BufferGeometry();
    const screenMat = new THREE.MeshBasicMaterial({
      map: this.standbyTexture,
      toneMapped: false,
      side: THREE.FrontSide,
    });
    this.screenMesh = new THREE.Mesh(screenGeo, screenMat);
    this.screenMesh.name = 'VirtualPCMonitorScreen';

    this.bezelMaterial = new THREE.MeshStandardMaterial({
      color: 0x111827,
      metalness: 0.78,
      roughness: 0.28,
    });

    this.accentHandleMaterial = new THREE.MeshStandardMaterial({
      color: 0x22d3ee,
      emissive: 0x083344,
      emissiveIntensity: 0.5,
      metalness: 0.4,
      roughness: 0.3,
    });

    const barGeo = new THREE.BoxGeometry(1, 1, 1);
    this.topBezelMesh = new THREE.Mesh(barGeo, this.bezelMaterial);
    this.bottomBezelMesh = new THREE.Mesh(barGeo, this.bezelMaterial);
    this.leftBezelMesh = new THREE.Mesh(barGeo, this.bezelMaterial);
    this.rightBezelMesh = new THREE.Mesh(barGeo, this.bezelMaterial);
    this.rearSpineMesh = new THREE.Mesh(barGeo, this.bezelMaterial);

    const handleGeo = new THREE.CylinderGeometry(0.018, 0.018, 0.014, 16);
    handleGeo.rotateX(Math.PI / 2);
    for (let i = 0; i < 4; i++) {
      const handle = new THREE.Mesh(handleGeo, this.accentHandleMaterial);
      this.cornerHandles.push(handle);
      this.bezelGroup.add(handle);
    }

    this.bezelGroup.add(
      this.topBezelMesh,
      this.bottomBezelMesh,
      this.leftBezelMesh,
      this.rightBezelMesh,
      this.rearSpineMesh
    );

    this.monitorGroup.add(this.screenMesh, this.bezelGroup);
    this.rebuildMonitorGeometry();
  }

  override init(): void {
    const anchorParent = this.spatialTracking.getAnchorGroup();
    anchorParent.add(this.monitorGroup);

    // Position comfortably in front of user eye height
    this.recenterImmediate();

    this.bus.on('settings:changed', (settings) => {
      this.targetWidth = settings.monitorWidthMeters;
      this.targetDistance = settings.monitorDistanceMeters;
      this.targetCurvature = settings.monitorCurvature;
      this.targetElevation = settings.monitorElevationMeters;
    });

    this.bus.on('stream:track', ({ stream, width, height }) => {
      this.setRemoteStream(stream, width, height);
    });

    this.bus.on('stream:state', ({ state, roomCode }) => {
      this.currentStreamState = state;
      this.currentRoomCode = roomCode;
      if (!this.hasActiveStream) {
        this.redrawStandbyCanvas();
      }
    });

    this.bus.on('monitor:recenter', () => {
      this.recenterToViewer();
    });

    this.bus.on('monitor:place-on-surface', () => {
      void this.placeOnDetectedSurface();
    });
  }

  setActive(active: boolean): void {
    this.monitorGroup.visible = active;
  }

  getMonitorObject(): THREE.Group {
    return this.monitorGroup;
  }

  getVideoElement(): HTMLVideoElement {
    return this.streamVideoEl;
  }

  recenterImmediate(): void {
    if (!xb.core.renderer.xr.isPresenting && xb.camera.position.y === 0) {
      xb.camera.position.set(0, xb.user.height || 1.6, 0);
    }
    const camPos = xb.camera.position;
    this.scratchForward.set(0, 0, -1).applyQuaternion(xb.camera.quaternion);
    this.scratchForward.y = 0;
    if (this.scratchForward.lengthSq() < 1e-4) {
      this.scratchForward.set(0, 0, -1);
    } else {
      this.scratchForward.normalize();
    }

    this.targetPosition
      .copy(camPos)
      .addScaledVector(this.scratchForward, this.targetDistance);
    this.targetPosition.y = camPos.y + this.targetElevation;

    this.scratchLookMat.lookAt(camPos, this.targetPosition, this.scratchUp);
    this.targetQuaternion.setFromRotationMatrix(this.scratchLookMat);

    this.monitorGroup.position.copy(this.targetPosition);
    this.monitorGroup.quaternion.copy(this.targetQuaternion);
  }

  recenterToViewer(): void {
    if (!xb.core.renderer.xr.isPresenting && xb.camera.position.y === 0) {
      xb.camera.position.set(0, xb.user.height || 1.6, 0);
    }
    const camPos = xb.camera.position;
    this.scratchForward.set(0, 0, -1).applyQuaternion(xb.camera.quaternion);
    this.scratchForward.y = 0;
    if (this.scratchForward.lengthSq() < 1e-4) {
      this.scratchForward.set(0, 0, -1);
    } else {
      this.scratchForward.normalize();
    }

    this.targetPosition
      .copy(camPos)
      .addScaledVector(this.scratchForward, this.targetDistance);
    this.targetPosition.y = camPos.y + this.targetElevation;

    this.scratchLookMat.lookAt(camPos, this.targetPosition, this.scratchUp);
    this.targetQuaternion.setFromRotationMatrix(this.scratchLookMat);

    void this.spatialTracking.anchorObjectAtPose(
      this.targetPosition,
      this.targetQuaternion
    );
  }

  async placeOnDetectedSurface(): Promise<boolean> {
    const hitMat = this.spatialTracking.getLastSurfaceHit();
    if (!hitMat) return false;

    this.scratchPos.setFromMatrixPosition(hitMat);
    const height = this.currentWidth / this.streamAspectRatio;
    this.targetPosition.set(
      this.scratchPos.x,
      this.scratchPos.y + height * 0.55 + 0.08,
      this.scratchPos.z
    );

    this.scratchLookMat.lookAt(
      xb.camera.position,
      this.targetPosition,
      this.scratchUp
    );
    this.targetQuaternion.setFromRotationMatrix(this.scratchLookMat);

    await this.spatialTracking.anchorObjectAtPose(
      this.targetPosition,
      this.targetQuaternion
    );
    return true;
  }

  nudgeWorldPosition(deltaX: number, deltaY: number, deltaZ: number): void {
    this.targetPosition.x += deltaX;
    this.targetPosition.y = Math.max(0.3, Math.min(3.2, this.targetPosition.y + deltaY));
    this.targetPosition.z += deltaZ;
  }

  setWorldPositionDirect(x: number, y: number, z: number): void {
    this.targetPosition.set(x, y, z);
    this.scratchLookMat.lookAt(
      xb.camera.position,
      this.targetPosition,
      this.scratchUp
    );
    this.targetQuaternion.setFromRotationMatrix(this.scratchLookMat);
  }

  setRemoteStream(stream: MediaStream | null, width: number, height: number): void {
    if (!stream) {
      this.hasActiveStream = false;
      this.streamVideoEl.srcObject = null;
      this.videoTexture?.dispose();
      this.videoTexture = null;
      this.screenMesh.material.map = this.standbyTexture;
      this.screenMesh.material.needsUpdate = true;
      this.redrawStandbyCanvas();
      return;
    }

    this.streamVideoEl.srcObject = stream;
    void this.streamVideoEl.play().catch(() => {});

    const updateAspect = () => {
      const vw = this.streamVideoEl.videoWidth || width || 1920;
      const vh = this.streamVideoEl.videoHeight || height || 1080;
      if (vw > 0 && vh > 0) {
        this.streamAspectRatio = Math.max(0.8, Math.min(4.0, vw / vh));
        this.rebuildMonitorGeometry();
      }
    };

    this.streamVideoEl.onloadedmetadata = updateAspect;
    if (width > 0 && height > 0) {
      this.streamAspectRatio = Math.max(0.8, Math.min(4.0, width / height));
      this.rebuildMonitorGeometry();
    }

    this.videoTexture?.dispose();
    this.videoTexture = new THREE.VideoTexture(this.streamVideoEl);
    this.videoTexture.colorSpace = THREE.SRGBColorSpace;
    this.videoTexture.minFilter = THREE.LinearFilter;
    this.videoTexture.magFilter = THREE.LinearFilter;
    this.videoTexture.generateMipmaps = false;

    const renderer = xb.core.renderer;
    if (renderer instanceof THREE.WebGLRenderer) {
      this.videoTexture.anisotropy = Math.min(
        8,
        renderer.capabilities.getMaxAnisotropy()
      );
    }

    this.screenMesh.material.map = this.videoTexture;
    this.screenMesh.material.needsUpdate = true;
    this.hasActiveStream = true;
  }

  override update(): void {
    const dt = Math.min(0.05, xb.getDeltaTime() || 0.016);

    // Smoothly damp transform toward target pose
    const alpha = 1 - Math.exp(-10 * dt);
    this.monitorGroup.position.lerp(this.targetPosition, alpha);
    this.monitorGroup.quaternion.slerp(this.targetQuaternion, alpha);

    // Smoothly damp width, distance, curvature, elevation
    const prevDist = this.currentDistance;
    this.currentWidth = THREE.MathUtils.damp(
      this.currentWidth,
      this.targetWidth,
      10,
      dt
    );
    this.currentDistance = THREE.MathUtils.damp(
      this.currentDistance,
      this.targetDistance,
      10,
      dt
    );
    this.currentCurvature = THREE.MathUtils.damp(
      this.currentCurvature,
      this.targetCurvature,
      10,
      dt
    );
    const prevElev = this.currentElevation;
    this.currentElevation = THREE.MathUtils.damp(
      this.currentElevation,
      this.targetElevation,
      10,
      dt
    );

    if (Math.abs(this.currentDistance - prevDist) > 0.0005) {
      // Slide along current viewer-to-monitor vector when distance slider changes
      this.scratchPos.subVectors(this.targetPosition, xb.camera.position);
      const horizLen = Math.hypot(this.scratchPos.x, this.scratchPos.z);
      if (horizLen > 0.05) {
        const scale = this.currentDistance / horizLen;
        this.targetPosition.x = xb.camera.position.x + this.scratchPos.x * scale;
        this.targetPosition.z = xb.camera.position.z + this.scratchPos.z * scale;
      }
    }

    if (Math.abs(this.currentElevation - prevElev) > 0.0005) {
      this.targetPosition.y += this.currentElevation - prevElev;
    }

    this.rebuildMonitorGeometry();
  }

  private rebuildMonitorGeometry(): void {
    const sig = `${this.currentWidth.toFixed(3)}|${this.currentCurvature.toFixed(3)}|${this.streamAspectRatio.toFixed(3)}`;
    if (sig === this.lastMeshSignature) return;
    this.lastMeshSignature = sig;

    const width = this.currentWidth;
    const height = width / this.streamAspectRatio;
    const meshData = buildCurvedMonitorMeshData(
      width,
      height,
      this.currentCurvature,
      40,
      4
    );

    const geo = this.screenMesh.geometry;
    geo.setAttribute(
      'position',
      new THREE.BufferAttribute(meshData.positions, 3)
    );
    geo.setAttribute('normal', new THREE.BufferAttribute(meshData.normals, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(meshData.uvs, 2));
    geo.setIndex(new THREE.BufferAttribute(meshData.indices, 1));
    geo.computeBoundingSphere();
    geo.computeBoundingBox();

    // Update composite bezel & corner handles around the curved surface
    const bezelThickness = 0.022;
    const bezelDepth = 0.024;
    const leftEdge = evaluateMonitorSurfacePoint(
      0,
      0.5,
      width,
      height,
      this.currentCurvature
    );
    const rightEdge = evaluateMonitorSurfacePoint(
      1,
      0.5,
      width,
      height,
      this.currentCurvature
    );
    const centerPoint = evaluateMonitorSurfacePoint(
      0.5,
      0.5,
      width,
      height,
      this.currentCurvature
    );

    this.leftBezelMesh.position.set(
      leftEdge.x - bezelThickness * 0.5,
      0,
      leftEdge.z - bezelDepth * 0.25
    );
    this.leftBezelMesh.rotation.set(0, leftEdge.yawRad, 0);
    this.leftBezelMesh.scale.set(bezelThickness, height + bezelThickness * 2, bezelDepth);

    this.rightBezelMesh.position.set(
      rightEdge.x + bezelThickness * 0.5,
      0,
      rightEdge.z - bezelDepth * 0.25
    );
    this.rightBezelMesh.rotation.set(0, rightEdge.yawRad, 0);
    this.rightBezelMesh.scale.set(bezelThickness, height + bezelThickness * 2, bezelDepth);

    const chordWidth = rightEdge.x - leftEdge.x + bezelThickness * 2;
    const avgEdgeZ = (leftEdge.z + centerPoint.z) * 0.5 - bezelDepth * 0.3;

    this.topBezelMesh.position.set(0, height * 0.5 + bezelThickness * 0.5, avgEdgeZ);
    this.topBezelMesh.scale.set(chordWidth, bezelThickness, bezelDepth);

    this.bottomBezelMesh.position.set(0, -height * 0.5 - bezelThickness * 0.5, avgEdgeZ);
    this.bottomBezelMesh.scale.set(chordWidth, bezelThickness * 1.4, bezelDepth);

    this.rearSpineMesh.position.set(0, 0, -0.032);
    this.rearSpineMesh.scale.set(width * 0.42, height * 0.24, 0.028);

    const corners: Array<[number, number]> = [
      [0, 1],
      [1, 1],
      [0, 0],
      [1, 0],
    ];
    corners.forEach(([u, v], i) => {
      const pt = evaluateMonitorSurfacePoint(
        u,
        v,
        width,
        height,
        this.currentCurvature
      );
      const handle = this.cornerHandles[i];
      if (!handle) return;
      handle.position.set(
        pt.x + (u === 0 ? -0.025 : 0.025),
        pt.y + (v === 0 ? -0.025 : 0.025),
        pt.z + 0.005
      );
      handle.rotation.set(0, pt.yawRad, 0);
    });
  }

  private redrawStandbyCanvas(): void {
    const ctx = this.standbyCanvas.getContext('2d');
    if (!ctx) return;
    const w = this.standbyCanvas.width;
    const h = this.standbyCanvas.height;

    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#0f172a');
    grad.addColorStop(1, '#09111f');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Subtle technical grid
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.14)';
    ctx.lineWidth = 1;
    for (let x = 0; x <= w; x += 64) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = 0; y <= h; y += 64) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    // Outer frame border
    ctx.strokeStyle = 'rgba(34, 211, 238, 0.72)';
    ctx.lineWidth = 5;
    ctx.strokeRect(22, 22, w - 44, h - 44);

    ctx.textAlign = 'center';
    ctx.fillStyle = '#22d3ee';
    ctx.font = '600 28px "Plus Jakarta Sans", sans-serif';
    ctx.fillText('SPATIALDECK VIRTUAL MONITOR', w / 2, h / 2 - 90);

    ctx.fillStyle = '#f8fafc';
    ctx.font = '700 44px "Plus Jakarta Sans", sans-serif';
    const statusHeadline =
      this.currentStreamState === 'negotiating'
        ? 'Negotiating WebRTC Video Stream...'
        : this.currentStreamState === 'waiting-peer'
          ? 'Waiting for Desktop Screen Sender'
          : this.currentStreamState === 'connecting-signaling'
            ? 'Connecting Signaling Server...'
            : 'Ready to Pair with Your PC';
    ctx.fillText(statusHeadline, w / 2, h / 2 - 20);

    if (this.currentRoomCode) {
      ctx.fillStyle = '#94a3b8';
      ctx.font = '500 26px "Plus Jakarta Sans", sans-serif';
      ctx.fillText('Open Desktop Sender on your PC & enter code:', w / 2, h / 2 + 45);

      ctx.fillStyle = '#22d3ee';
      ctx.font = '700 64px "JetBrains Mono", monospace';
      ctx.fillText(this.currentRoomCode, w / 2, h / 2 + 125);
    } else {
      ctx.fillStyle = '#94a3b8';
      ctx.font = '500 24px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(
        'Pair a Desktop Sender in Setup Mode to stream your live PC screen',
        w / 2,
        h / 2 + 45
      );
    }

    this.standbyTexture.needsUpdate = true;
  }

  override dispose(): void {
    this.videoTexture?.dispose();
    this.standbyTexture.dispose();
    this.screenMesh.geometry.dispose();
    this.screenMesh.material.dispose();
    this.bezelMaterial.dispose();
    this.accentHandleMaterial.dispose();
    this.topBezelMesh.geometry.dispose();
    this.cornerHandles[0]?.geometry.dispose();
    this.streamVideoEl.srcObject = null;
  }
}
