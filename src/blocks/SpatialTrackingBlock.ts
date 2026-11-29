import * as THREE from 'three';
import * as xb from 'xrblocks';
import type { TrackingCapabilityMode } from '../types/xr';
import { computeDeviceOrientationQuaternion } from '../utils/spatialMath';
import type { XREventBus } from './EventBus';

export class SpatialTrackingBlock extends xb.Script {
  private mode: TrackingCapabilityMode = 'manual-3dof';
  private hitTestSource: XRHitTestSource | null = null;
  private lastHitTransform: THREE.Matrix4 | null = null;
  private activeAnchor: xb.TrackedAnchor | null = null;
  private anchorGroup = new THREE.Group();
  private reticleMesh: THREE.Mesh;

  // DeviceOrientation 3DoF fallback state
  private orientationListenerBound = false;
  private orientationActive = false;
  private targetQuat = new THREE.Quaternion();
  private baselineYawQuat: THREE.Quaternion | null = null;
  private manualYawOffset = 0;
  private manualPitchOffset = 0;
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');

  constructor(private bus: XREventBus) {
    super();

    // Crisp subtle surface placement reticle when WebXR hit-test finds a real-world plane
    const ringGeo = new THREE.RingGeometry(0.06, 0.085, 36);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x22d3ee,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.reticleMesh = new THREE.Mesh(ringGeo, ringMat);
    this.reticleMesh.visible = false;
  }

  override init(): void {
    if (!xb.core.renderer.xr.isPresenting) {
      xb.camera.position.set(0, xb.user.height, 0);
      xb.camera.quaternion.identity();
    }
    this.add(this.reticleMesh);
    this.add(this.anchorGroup);
    this.emitTrackingState();
  }

  getAnchorGroup(): THREE.Group {
    return this.anchorGroup;
  }

  getMode(): TrackingCapabilityMode {
    return this.mode;
  }

  getLastSurfaceHit(): THREE.Matrix4 | null {
    return this.lastHitTransform;
  }

  override onXRSessionStarted(session: XRSession): void {
    this.stopDeviceOrientation();
    const anchorsCap = xb.core.world.anchors?.capability;
    if (anchorsCap === 'persistent' || anchorsCap === 'session-only') {
      this.mode = 'webxr-spatial-anchors';
    } else {
      this.mode = 'webxr-local-floor';
    }

    // Request WebXR hit-test source if supported by the browser/device
    if (typeof session.requestHitTestSource === 'function') {
      session
        .requestReferenceSpace('viewer')
        .then((viewerSpace) => {
          return session.requestHitTestSource?.({ space: viewerSpace });
        })
        .then((source) => {
          if (source) this.hitTestSource = source;
        })
        .catch(() => {
          this.hitTestSource = null;
        });
    }

    this.emitTrackingState();
  }

  override onXRSessionEnded(): void {
    this.hitTestSource?.cancel();
    this.hitTestSource = null;
    this.lastHitTransform = null;
    this.reticleMesh.visible = false;
    this.activeAnchor = null;
    this.mode = this.orientationActive ? 'device-orientation' : 'manual-3dof';
    this.emitTrackingState();
  }

  async enableDeviceOrientationFallback(): Promise<boolean> {
    if (typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) {
      this.mode = 'manual-3dof';
      this.emitTrackingState();
      return false;
    }

    const DOE = DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<PermissionState>;
    };

    if (typeof DOE.requestPermission === 'function') {
      try {
        const perm = await DOE.requestPermission();
        if (perm !== 'granted') {
          this.mode = 'manual-3dof';
          this.emitTrackingState();
          return false;
        }
      } catch {
        this.mode = 'manual-3dof';
        this.emitTrackingState();
        return false;
      }
    }

    if (!this.orientationListenerBound) {
      window.addEventListener('deviceorientation', this.handleDeviceOrientation);
      this.orientationListenerBound = true;
    }
    this.baselineYawQuat = null;
    this.mode = 'device-orientation';
    this.emitTrackingState();
    return true;
  }

  stopDeviceOrientation(): void {
    if (this.orientationListenerBound && typeof window !== 'undefined') {
      window.removeEventListener('deviceorientation', this.handleDeviceOrientation);
      this.orientationListenerBound = false;
    }
    this.orientationActive = false;
  }

  applyManualLookDelta(deltaYawRad: number, deltaPitchRad: number): void {
    this.manualYawOffset += deltaYawRad;
    this.manualPitchOffset = Math.max(
      -Math.PI / 2.4,
      Math.min(Math.PI / 2.4, this.manualPitchOffset + deltaPitchRad)
    );
  }

  resetCameraOrientation(): void {
    this.baselineYawQuat = null;
    this.manualYawOffset = 0;
    this.manualPitchOffset = 0;
    if (!xb.core.renderer.xr.isPresenting) {
      xb.camera.position.set(0, xb.user.height, 0);
      xb.camera.quaternion.identity();
    }
  }

  async anchorObjectAtPose(worldPosition: THREE.Vector3, worldQuat: THREE.Quaternion): Promise<boolean> {
    if (!xb.core.renderer.xr.isPresenting) {
      this.anchorGroup.position.copy(worldPosition);
      this.anchorGroup.quaternion.copy(worldQuat);
      this.emitTrackingState();
      return false;
    }

    const anchors = xb.core.world.anchors;
    if (
      anchors &&
      (anchors.capability === 'persistent' ||
        anchors.capability === 'session-only')
    ) {
      try {
        if (this.activeAnchor) {
          anchors.delete(this.activeAnchor.id);
          this.activeAnchor = null;
        }
        const pose = new XRRigidTransform(
          { x: worldPosition.x, y: worldPosition.y, z: worldPosition.z, w: 1 },
          { x: worldQuat.x, y: worldQuat.y, z: worldQuat.z, w: worldQuat.w }
        );
        const created = await anchors.create(pose, 'virtual-pc-monitor');
        if (created) {
          this.activeAnchor = created;
          this.anchorGroup.position.copy(worldPosition);
          this.anchorGroup.quaternion.copy(worldQuat);
          this.emitTrackingState();
          return true;
        }
      } catch {
        // Fallback to local-floor coordinates
      }
    }

    this.anchorGroup.position.copy(worldPosition);
    this.anchorGroup.quaternion.copy(worldQuat);
    this.emitTrackingState();
    return false;
  }

  private demoStaticCamera = false;

  setDemoStaticCamera(enabled: boolean): void {
    this.demoStaticCamera = enabled;
    if (enabled) {
      this.stopDeviceOrientation();
      this.resetCameraOrientation();
    }
  }

  override update(_time: number, frame?: XRFrame): void {
    const inXR = xb.core.renderer.xr.isPresenting;

    if (inXR && frame) {
      const refSpace = xb.core.renderer.xr.getReferenceSpace?.();
      if (refSpace) {
        // Update active WebXR spatial anchor pose
        if (this.activeAnchor && xb.core.world.anchors) {
          const anchorPose = xb.core.world.anchors.getPose(
            this.activeAnchor.id,
            refSpace
          );
          if (anchorPose) {
            const { position, orientation } = anchorPose.transform;
            this.anchorGroup.position.set(position.x, position.y, position.z);
            this.anchorGroup.quaternion.set(
              orientation.x,
              orientation.y,
              orientation.z,
              orientation.w
            );
          }
        }

        // Update WebXR hit-test reticle on physical surfaces
        if (this.hitTestSource) {
          const hits = frame.getHitTestResults(this.hitTestSource);
          if (hits.length > 0) {
            const pose = hits[0].getPose(refSpace);
            if (pose) {
              if (!this.lastHitTransform) {
                this.lastHitTransform = new THREE.Matrix4();
              }
              this.lastHitTransform.fromArray(pose.transform.matrix);
              this.reticleMesh.visible = true;
              this.reticleMesh.position.setFromMatrixPosition(this.lastHitTransform);
              this.reticleMesh.quaternion.setFromRotationMatrix(this.lastHitTransform);
            }
          } else {
            this.reticleMesh.visible = false;
            this.lastHitTransform = null;
          }
        }
      }
      return;
    }

    if (this.demoStaticCamera) {
      xb.camera.position.set(0, xb.user.height, 0);
      xb.camera.quaternion.identity();
      return;
    }

    // Non-WebXR camera orientation fallback (3DoF gyroscope or manual touch orbit)
    if (this.orientationActive) {
      xb.camera.position.set(0, xb.user.height, 0);
      xb.camera.quaternion.slerp(this.targetQuat, 0.35);
    } else {
      xb.camera.position.set(0, xb.user.height, 0);
      this.tmpEuler.set(this.manualPitchOffset, this.manualYawOffset, 0, 'YXZ');
      this.tmpQuat.setFromEuler(this.tmpEuler);
      xb.camera.quaternion.slerp(this.tmpQuat, 0.3);
    }
  }

  private handleDeviceOrientation = (event: DeviceOrientationEvent): void => {
    if (
      event.alpha === null ||
      event.beta === null ||
      event.gamma === null
    ) {
      return;
    }
    const screenAngle =
      typeof window.screen?.orientation?.angle === 'number'
        ? window.screen.orientation.angle
        : 0;

    const q = computeDeviceOrientationQuaternion(
      event.alpha,
      event.beta,
      event.gamma,
      screenAngle
    );
    this.tmpQuat.set(q.x, q.y, q.z, q.w);

    // Capture initial yaw heading so monitor spawns directly in front of user
    if (!this.baselineYawQuat) {
      this.tmpEuler.setFromQuaternion(this.tmpQuat, 'YXZ');
      this.baselineYawQuat = new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(0, 1, 0),
        -this.tmpEuler.y
      );
    }

    this.targetQuat.copy(this.baselineYawQuat).multiply(this.tmpQuat);
    if (!this.orientationActive) {
      this.orientationActive = true;
      this.mode = 'device-orientation';
      this.emitTrackingState();
    }
  };

  private emitTrackingState(): void {
    let text = 'Manual 3DoF Touch Navigation (No 6DoF Tracking)';
    if (this.mode === 'webxr-spatial-anchors') {
      text = this.activeAnchor
        ? 'WebXR 6DoF · World Anchor Locked'
        : 'WebXR 6DoF · Spatial Anchors Ready';
    } else if (this.mode === 'webxr-local-floor') {
      text = 'WebXR 6DoF · Local Floor Tracking';
    } else if (this.mode === 'device-orientation') {
      text = 'Orientation Fallback (3DoF Gyro — No Positional Anchoring)';
    }

    this.bus.emit('spatial:tracking', {
      mode: this.mode,
      isAnchored: Boolean(this.activeAnchor),
      surfaceDetected: Boolean(this.lastHitTransform),
      anchorStatusText: text,
    });
  }

  override dispose(): void {
    this.stopDeviceOrientation();
    this.hitTestSource?.cancel();
    this.hitTestSource = null;
    this.reticleMesh.geometry.dispose();
    (this.reticleMesh.material as THREE.Material).dispose();
  }
}
