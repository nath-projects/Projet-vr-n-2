import * as THREE from 'three';
import * as xb from 'xrblocks';
import type { TrackedHandData } from '../types/xr';
import type { XREventBus } from './EventBus';
import type { PinchOrbBlock } from './PinchOrbBlock';
import type { SettingsBlock } from './SettingsBlock';
import type { SpatialTrackingBlock } from './SpatialTrackingBlock';
import type { VirtualMonitorBlock } from './VirtualMonitorBlock';

export class InteractionBlock extends xb.Script {
  private domTarget: HTMLElement | null = null;
  private activePointers = new Map<number, { x: number; y: number }>();
  private lastPinchDistancePx = 0;
  private draggingMonitor = false;
  private demoMode = false;
  private draggingOrb = false;

  // 3D Hand Pinch-to-Move Monitor state
  private handGrabActive = false;
  private grabHandedness: 'left' | 'right' | null = null;
  private prevPinchWorld = new THREE.Vector3();
  private readonly monitorWorldPos = new THREE.Vector3();
  private readonly raycaster = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();

  constructor(
    private bus: XREventBus,
    private settingsBlock: SettingsBlock,
    private spatialTracking: SpatialTrackingBlock,
    private virtualMonitor: VirtualMonitorBlock,
    private pinchOrb?: PinchOrbBlock
  ) {
    super();
  }

  setDemoMode(enabled: boolean): void {
    this.demoMode = enabled;
    this.draggingOrb = false;
    this.draggingMonitor = false;
  }

  override init(): void {
    this.bus.on('hands:landmarks', ({ hands }) => {
      this.processHandPinchInteraction(hands);
    });
  }

  attachTouchElement(el: HTMLElement | null): void {
    if (this.domTarget === el) return;
    this.detachTouchElement();
    this.domTarget = el;
    if (!el) return;

    el.addEventListener('pointerdown', this.onPointerDown);
    el.addEventListener('pointermove', this.onPointerMove);
    el.addEventListener('pointerup', this.onPointerUp);
    el.addEventListener('pointercancel', this.onPointerUp);
    el.addEventListener('wheel', this.onWheel, { passive: false });
  }

  detachTouchElement(): void {
    if (!this.domTarget) return;
    this.domTarget.removeEventListener('pointerdown', this.onPointerDown);
    this.domTarget.removeEventListener('pointermove', this.onPointerMove);
    this.domTarget.removeEventListener('pointerup', this.onPointerUp);
    this.domTarget.removeEventListener('pointercancel', this.onPointerUp);
    this.domTarget.removeEventListener('wheel', this.onWheel);
    this.domTarget = null;
    this.activePointers.clear();
  }

  private onPointerDown = (e: PointerEvent): void => {
    // Ignore pointer interactions originating from HUD buttons/sliders
    const target = e.target as HTMLElement | null;
    if (target && target.closest('[data-ar-hud="true"]')) return;

    this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (this.activePointers.size === 1) {
      this.ndc.x = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
      this.ndc.y = -(e.clientY / Math.max(1, window.innerHeight)) * 2 + 1;
      this.raycaster.setFromCamera(this.ndc, xb.camera);

      if (this.demoMode && this.pinchOrb) {
        const orbHits = this.raycaster.intersectObject(
          this.pinchOrb.getOrbObject(),
          true
        );
        this.draggingOrb = orbHits.length > 0;
        if (this.draggingOrb) {
          this.pinchOrb.beginPointerDrag();
        }
        return;
      }

      // Check if pointer directly tapped the 3D virtual monitor to drag-reposition it
      const hits = this.raycaster.intersectObject(
        this.virtualMonitor.getMonitorObject(),
        true
      );
      this.draggingMonitor = hits.length > 0;
    } else if (this.activePointers.size === 2) {
      this.draggingMonitor = false;
      this.lastPinchDistancePx = this.computeTwoPointerDistance();
    }
  };

  private onPointerMove = (e: PointerEvent): void => {
    const prev = this.activePointers.get(e.pointerId);
    if (!prev) return;

    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (this.demoMode) {
      if (this.draggingOrb && this.pinchOrb && this.activePointers.size === 1) {
        this.ndc.x = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
        this.ndc.y = -(e.clientY / Math.max(1, window.innerHeight)) * 2 + 1;
        this.raycaster.setFromCamera(this.ndc, xb.camera);
        this.pinchOrb.movePointerDragByRay(
          this.raycaster.ray.origin,
          this.raycaster.ray.direction
        );
      }
      return;
    }

    if (this.activePointers.size === 1) {
      if (this.draggingMonitor) {
        const current = this.settingsBlock.get();
        const scale = current.monitorDistanceMeters * 0.0022;
        this.virtualMonitor.nudgeWorldPosition(dx * scale, -dy * scale, 0);
      } else {
        // Look around in manual 3DoF mode
        this.spatialTracking.applyManualLookDelta(-dx * 0.0035, -dy * 0.0035);
      }
    } else if (this.activePointers.size === 2) {
      const dist = this.computeTwoPointerDistance();
      if (this.lastPinchDistancePx > 0) {
        const deltaRatio = (dist - this.lastPinchDistancePx) * 0.004;
        const current = this.settingsBlock.get();
        const nextWidth = THREE.MathUtils.clamp(
          current.monitorWidthMeters + deltaRatio,
          0.8,
          4.5
        );
        this.settingsBlock.update({
          monitorWidthMeters: Number(nextWidth.toFixed(2)),
        });
      }
      this.lastPinchDistancePx = dist;
    }
  };

  private onPointerUp = (e: PointerEvent): void => {
    this.activePointers.delete(e.pointerId);
    if (this.activePointers.size < 2) {
      this.lastPinchDistancePx = 0;
    }
    if (this.activePointers.size === 0) {
      this.draggingMonitor = false;
      if (this.draggingOrb) {
        this.draggingOrb = false;
        this.pinchOrb?.endPointerDrag();
      }
    }
  };

  private onWheel = (e: WheelEvent): void => {
    const target = e.target as HTMLElement | null;
    if (target && target.closest('[data-ar-hud="true"]')) return;
    e.preventDefault();
    const current = this.settingsBlock.get();
    const nextDist = THREE.MathUtils.clamp(
      current.monitorDistanceMeters + e.deltaY * 0.0012,
      0.8,
      5.0
    );
    this.settingsBlock.update({
      monitorDistanceMeters: Number(nextDist.toFixed(2)),
    });
  };

  private computeTwoPointerDistance(): number {
    const pts = Array.from(this.activePointers.values());
    if (pts.length < 2) return 0;
    return Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
  }

  private processHandPinchInteraction(hands: TrackedHandData[]): void {
    if (this.demoMode) return;
    const pinchingHand = hands.find((h) => h.isPinching);
    if (!pinchingHand) {
      this.handGrabActive = false;
      this.grabHandedness = null;
      return;
    }

    if (!this.handGrabActive) {
      // Activate hand-pinch repositioning when pinching close to monitor ray/bounds
      this.virtualMonitor.getMonitorObject().getWorldPosition(this.monitorWorldPos);
      const pinchVec = new THREE.Vector3(
        pinchingHand.pinchPoint.x,
        pinchingHand.pinchPoint.y,
        pinchingHand.pinchPoint.z
      );
      const distToMonitor = pinchVec.distanceTo(this.monitorWorldPos);
      // Allow both near-field direct pinch (< 1.2m) and far-field pinch grab
      if (distToMonitor < 3.5) {
        this.handGrabActive = true;
        this.grabHandedness = pinchingHand.handedness;
        this.prevPinchWorld.copy(pinchVec);
      }
      return;
    }

    if (this.grabHandedness !== pinchingHand.handedness) return;

    const dx = pinchingHand.pinchPoint.x - this.prevPinchWorld.x;
    const dy = pinchingHand.pinchPoint.y - this.prevPinchWorld.y;
    const dz = pinchingHand.pinchPoint.z - this.prevPinchWorld.z;

    // Amplify hand delta cleanly for effortless far-field monitor placement
    this.virtualMonitor.nudgeWorldPosition(dx * 3.2, dy * 3.2, dz * 2.5);
    this.prevPinchWorld.set(
      pinchingHand.pinchPoint.x,
      pinchingHand.pinchPoint.y,
      pinchingHand.pinchPoint.z
    );
  }

  override dispose(): void {
    this.detachTouchElement();
  }
}
