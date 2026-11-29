import * as THREE from 'three';
import * as xb from 'xrblocks';
import type { DemoOrbState, TrackedHandData } from '../types/xr';
import type { XREventBus } from './EventBus';

const DEFAULT_ORB_DEPTH = 0.56;
const ORB_GRAB_RAY_RADIUS = 0.145;
const ORB_HOVER_RAY_RADIUS = 0.19;

export class PinchOrbBlock extends xb.Script {
  private active = false;
  private orbGroup = new THREE.Group();
  private torusMesh: THREE.Mesh<THREE.TorusGeometry, THREE.MeshStandardMaterial>;
  private discMesh: THREE.Mesh<THREE.CircleGeometry, THREE.MeshBasicMaterial>;
  private haloMesh: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  private centerDotMesh: THREE.Mesh<THREE.CircleGeometry, THREE.MeshBasicMaterial>;

  private targetPos = new THREE.Vector3(0, 1.6, -DEFAULT_ORB_DEPTH);
  private currentPos = new THREE.Vector3(0, 1.6, -DEFAULT_ORB_DEPTH);
  private currentScale = 1;
  private targetScale = 1;

  private grabbedBy: 'left' | 'right' | 'pointer' | null = null;
  private hovered = false;
  private grabPlaneZ = -DEFAULT_ORB_DEPTH;
  private grabOffsetXY = new THREE.Vector2(0, 0);
  private pointerDragging = false;

  private lastEmitTime = 0;
  private lastEmittedGrabbed = false;
  private lastEmittedHovered = false;

  // Scratch vectors (zero per-frame allocations)
  private readonly rayDir = new THREE.Vector3();
  private readonly projectedPt = new THREE.Vector3();
  private readonly camPos = new THREE.Vector3();

  constructor(private bus: XREventBus) {
    super();

    this.orbGroup.name = 'PinchTargetRing';
    this.orbGroup.visible = false;

    const torusGeo = new THREE.TorusGeometry(0.088, 0.011, 20, 56);
    const torusMat = new THREE.MeshStandardMaterial({
      color: 0x22d3ee,
      emissive: 0x0891b2,
      emissiveIntensity: 0.75,
      roughness: 0.22,
      metalness: 0.38,
    });
    this.torusMesh = new THREE.Mesh(torusGeo, torusMat);

    const discGeo = new THREE.CircleGeometry(0.082, 48);
    const discMat = new THREE.MeshBasicMaterial({
      color: 0x06b6d4,
      transparent: true,
      opacity: 0.18,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.discMesh = new THREE.Mesh(discGeo, discMat);

    const haloGeo = new THREE.RingGeometry(0.105, 0.118, 56);
    const haloMat = new THREE.MeshBasicMaterial({
      color: 0x67e8f9,
      transparent: true,
      opacity: 0.48,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.haloMesh = new THREE.Mesh(haloGeo, haloMat);

    const dotGeo = new THREE.CircleGeometry(0.012, 24);
    const dotMat = new THREE.MeshBasicMaterial({
      color: 0xe0f2fe,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.centerDotMesh = new THREE.Mesh(dotGeo, dotMat);
    this.centerDotMesh.position.z = 0.004;

    this.orbGroup.add(
      this.discMesh,
      this.torusMesh,
      this.haloMesh,
      this.centerDotMesh
    );
  }

  override init(): void {
    this.add(this.orbGroup);

    this.bus.on('hands:landmarks', ({ hands }) => {
      if (!this.active) return;
      this.processHands(hands);
    });

    this.bus.on('demo:reset-orb', () => {
      this.resetPositionImmediate();
    });
  }

  setActive(active: boolean): void {
    this.active = active;
    this.orbGroup.visible = active;
    if (!active) {
      this.grabbedBy = null;
      this.hovered = false;
      this.pointerDragging = false;
    } else {
      this.resetPositionImmediate();
    }
  }

  getOrbObject(): THREE.Group {
    return this.orbGroup;
  }

  resetPositionImmediate(): void {
    const eyeY = xb.camera.position.y || xb.user.height || 1.6;
    this.targetPos.set(0, eyeY, -DEFAULT_ORB_DEPTH);
    this.currentPos.copy(this.targetPos);
    this.orbGroup.position.copy(this.currentPos);
    this.grabPlaneZ = -DEFAULT_ORB_DEPTH;
    this.grabbedBy = null;
    this.hovered = false;
    this.pointerDragging = false;
    this.targetScale = 1;
    this.currentScale = 1;
    this.orbGroup.scale.setScalar(1);
    this.applyVisualState();
    this.emitState(true);
  }

  beginPointerDrag(): void {
    if (!this.active) return;
    this.pointerDragging = true;
    this.grabbedBy = 'pointer';
    this.hovered = true;
    this.applyVisualState();
    this.emitState(true);
  }

  movePointerDragByRay(rayOrigin: THREE.Vector3, rayDirection: THREE.Vector3): void {
    if (!this.active || !this.pointerDragging) return;
    if (Math.abs(rayDirection.z) < 1e-4) return;
    const t = (this.currentPos.z - rayOrigin.z) / rayDirection.z;
    if (t <= 0) return;

    const x = THREE.MathUtils.clamp(rayOrigin.x + rayDirection.x * t, -0.65, 0.65);
    const eyeY = xb.camera.position.y || xb.user.height || 1.6;
    const y = THREE.MathUtils.clamp(
      rayOrigin.y + rayDirection.y * t,
      eyeY - 0.36,
      eyeY + 0.36
    );
    this.targetPos.set(x, y, this.currentPos.z);
  }

  endPointerDrag(): void {
    if (!this.pointerDragging) return;
    this.pointerDragging = false;
    this.grabbedBy = null;
    this.hovered = false;
    this.applyVisualState();
    this.emitState(true);
  }

  private processHands(hands: TrackedHandData[]): void {
    if (this.pointerDragging) return;

    const eyeY = xb.camera.position.y || xb.user.height || 1.6;
    this.camPos.copy(xb.camera.position);
    if (this.camPos.y === 0) this.camPos.set(0, eyeY, 0);

    // Maintain active grab if the grabbing hand stays pinched
    if (this.grabbedBy === 'left' || this.grabbedBy === 'right') {
      const grabbingHand = hands.find((h) => h.handedness === this.grabbedBy);
      if (grabbingHand && grabbingHand.isPinching) {
        if (this.projectPointOntoPlane(grabbingHand.pinchPoint, this.grabPlaneZ)) {
          const nextX = THREE.MathUtils.clamp(
            this.projectedPt.x + this.grabOffsetXY.x,
            -0.68,
            0.68
          );
          const nextY = THREE.MathUtils.clamp(
            this.projectedPt.y + this.grabOffsetXY.y,
            eyeY - 0.38,
            eyeY + 0.38
          );
          this.targetPos.set(nextX, nextY, this.grabPlaneZ);
        }
        this.hovered = true;
        this.applyVisualState();
        this.emitState(false);
        return;
      }

      // Released pinch
      this.grabbedBy = null;
    }

    // Check if any hand is hovering near or initiating a pinch over the circle
    let nextHovered = false;
    for (const hand of hands) {
      if (!this.projectPointOntoPlane(hand.pinchPoint, this.currentPos.z)) {
        continue;
      }
      const xyDist = Math.hypot(
        this.projectedPt.x - this.currentPos.x,
        this.projectedPt.y - this.currentPos.y
      );

      if (xyDist <= ORB_HOVER_RAY_RADIUS) {
        nextHovered = true;
      }

      if (hand.isPinching && xyDist <= ORB_GRAB_RAY_RADIUS) {
        this.grabbedBy = hand.handedness;
        this.grabPlaneZ = this.currentPos.z;
        this.grabOffsetXY.set(
          this.currentPos.x - this.projectedPt.x,
          this.currentPos.y - this.projectedPt.y
        );
        this.hovered = true;
        this.applyVisualState();
        this.emitState(true);
        return;
      }
    }

    this.hovered = nextHovered;
    this.applyVisualState();
    this.emitState(false);
  }

  private projectPointOntoPlane(
    pt: { x: number; y: number; z: number },
    planeZ: number
  ): boolean {
    this.rayDir.set(
      pt.x - this.camPos.x,
      pt.y - this.camPos.y,
      pt.z - this.camPos.z
    );
    if (Math.abs(this.rayDir.z) < 1e-4) return false;
    const t = (planeZ - this.camPos.z) / this.rayDir.z;
    if (t <= 0) return false;
    this.projectedPt.copy(this.camPos).addScaledVector(this.rayDir, t);
    return true;
  }

  private applyVisualState(): void {
    const isGrabbed = this.grabbedBy !== null;
    this.targetScale = isGrabbed ? 1.14 : this.hovered ? 1.06 : 1.0;

    if (isGrabbed) {
      this.torusMesh.material.color.setHex(0x34d399);
      this.torusMesh.material.emissive.setHex(0x059669);
      this.torusMesh.material.emissiveIntensity = 1.0;
      this.discMesh.material.color.setHex(0x10b981);
      this.discMesh.material.opacity = 0.28;
      this.haloMesh.material.color.setHex(0x6ee7b7);
      this.haloMesh.material.opacity = 0.85;
    } else if (this.hovered) {
      this.torusMesh.material.color.setHex(0x67e8f9);
      this.torusMesh.material.emissive.setHex(0x06b6d4);
      this.torusMesh.material.emissiveIntensity = 0.9;
      this.discMesh.material.color.setHex(0x22d3ee);
      this.discMesh.material.opacity = 0.24;
      this.haloMesh.material.color.setHex(0xa5f3fc);
      this.haloMesh.material.opacity = 0.72;
    } else {
      this.torusMesh.material.color.setHex(0x22d3ee);
      this.torusMesh.material.emissive.setHex(0x0891b2);
      this.torusMesh.material.emissiveIntensity = 0.75;
      this.discMesh.material.color.setHex(0x06b6d4);
      this.discMesh.material.opacity = 0.18;
      this.haloMesh.material.color.setHex(0x67e8f9);
      this.haloMesh.material.opacity = 0.45;
    }
  }

  override update(): void {
    if (!this.active) return;
    const dt = Math.min(0.05, xb.getDeltaTime() || 0.016);
    const alpha = 1 - Math.exp(-22 * dt);

    this.currentPos.lerp(this.targetPos, alpha);
    this.orbGroup.position.copy(this.currentPos);

    this.currentScale = THREE.MathUtils.damp(
      this.currentScale,
      this.targetScale,
      18,
      dt
    );
    this.orbGroup.scale.setScalar(this.currentScale);
    this.orbGroup.lookAt(xb.camera.position);
  }

  private emitState(force: boolean): void {
    const now = performance.now();
    const grabbed = this.grabbedBy !== null;
    if (
      !force &&
      grabbed === this.lastEmittedGrabbed &&
      this.hovered === this.lastEmittedHovered &&
      now - this.lastEmitTime < 120
    ) {
      return;
    }
    this.lastEmitTime = now;
    this.lastEmittedGrabbed = grabbed;
    this.lastEmittedHovered = this.hovered;

    const payload: DemoOrbState = {
      grabbed,
      hovered: this.hovered,
      grabbedBy: this.grabbedBy,
      position: {
        x: Number(this.currentPos.x.toFixed(3)),
        y: Number(this.currentPos.y.toFixed(3)),
        z: Number(this.currentPos.z.toFixed(3)),
      },
    };
    this.bus.emit('demo:orb', payload);
  }

  override dispose(): void {
    this.torusMesh.geometry.dispose();
    this.torusMesh.material.dispose();
    this.discMesh.geometry.dispose();
    this.discMesh.material.dispose();
    this.haloMesh.geometry.dispose();
    this.haloMesh.material.dispose();
    this.centerDotMesh.geometry.dispose();
    this.centerDotMesh.material.dispose();
  }
}
