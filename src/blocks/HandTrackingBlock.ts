import * as THREE from 'three';
import * as xb from 'xrblocks';
import type { HandLandmarker } from '@mediapipe/tasks-vision';
import type {
  HandTrackingSource,
  Landmark3D,
  TrackedHandData,
} from '../types/xr';
import {
  computePinchState,
  computePinchWithHysteresis,
  projectNormalizedLandmarkToCameraSpace,
} from '../utils/spatialMath';
import {
  computeScaleMatchedHandDepth,
  predictHandDuringDropout,
  stabilizeHandLandmarks,
  type HandKinematicMemory,
} from '../utils/handKinematics';
import type { CameraPassthroughBlock } from './CameraPassthroughBlock';
import type { XREventBus } from './EventBus';

// Canonical 21-landmark WebXR joint mapping matching MediaPipe Hands topology
const WEBXR_JOINT_ORDER: xb.JointName[] = [
  'wrist',
  'thumb-metacarpal',
  'thumb-phalanx-proximal',
  'thumb-phalanx-distal',
  'thumb-tip',
  'index-finger-phalanx-proximal',
  'index-finger-phalanx-intermediate',
  'index-finger-phalanx-distal',
  'index-finger-tip',
  'middle-finger-phalanx-proximal',
  'middle-finger-phalanx-intermediate',
  'middle-finger-phalanx-distal',
  'middle-finger-tip',
  'ring-finger-phalanx-proximal',
  'ring-finger-phalanx-intermediate',
  'ring-finger-phalanx-distal',
  'ring-finger-tip',
  'pinky-finger-phalanx-proximal',
  'pinky-finger-phalanx-intermediate',
  'pinky-finger-phalanx-distal',
  'pinky-finger-tip',
];

export class HandTrackingBlock extends xb.Script {
  private enabled = true;
  private source: HandTrackingSource = 'disabled';
  private handLandmarker: HandLandmarker | null = null;
  private isInitializingMediaPipe = false;
  private lastVideoTime = -1;
  private lastInferTimestamp = 0;
  private inferTimestamps: number[] = [];
  private measuredFps = 0;
  private latestHands: TrackedHandData[] = [];
  private disposed = false;
  private prevPinchState: { left: boolean; right: boolean } = {
    left: false,
    right: false,
  };
  private kinematicMemory: {
    left: HandKinematicMemory | null;
    right: HandKinematicMemory | null;
  } = {
    left: null,
    right: null,
  };

  // Scratch vectors to project MediaPipe camera-space landmarks into 3D world space
  private readonly tmpVec = new THREE.Vector3();

  constructor(
    private bus: XREventBus,
    private cameraPassthrough: CameraPassthroughBlock,
    initialEnabled: boolean
  ) {
    super();
    this.enabled = initialEnabled;
  }

  override init(): void {
    this.bus.on('settings:changed', (settings) => {
      this.setEnabled(settings.handTrackingEnabled);
    });

    if (this.enabled) {
      void this.ensureMediaPipeInitialized();
    } else {
      this.setSource('disabled');
    }
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.latestHands = [];
      this.measuredFps = 0;
      this.setSource('disabled');
      this.bus.emit('hands:landmarks', { hands: [], trackingFps: 0 });
    } else if (!this.handLandmarker && !xb.core.renderer.xr.isPresenting) {
      void this.ensureMediaPipeInitialized();
    }
  }

  getLatestHands(): TrackedHandData[] {
    return this.latestHands;
  }

  getMeasuredFps(): number {
    return this.measuredFps;
  }

  getSource(): HandTrackingSource {
    return this.source;
  }

  async ensureMediaPipeInitialized(): Promise<void> {
    if (this.handLandmarker || this.isInitializingMediaPipe || this.disposed) {
      return;
    }
    this.isInitializingMediaPipe = true;
    this.setSource('initializing');

    try {
      const vision = await import('@mediapipe/tasks-vision');
      const fileset = await vision.FilesetResolver.forVisionTasks(
        '/mediapipe/wasm'
      );

      let landmarker: HandLandmarker;
      try {
        landmarker = await vision.HandLandmarker.createFromOptions(fileset, {
          baseOptions: {
            modelAssetPath: '/mediapipe/hand_landmarker.task',
            delegate: 'GPU',
          },
          runningMode: 'VIDEO',
          numHands: 2,
          minHandDetectionConfidence: 0.45,
          minHandPresenceConfidence: 0.4,
          minTrackingConfidence: 0.35,
        });
      } catch {
        // Fallback to CPU delegate if WebGL GPU delegate is unavailable
        landmarker = await vision.HandLandmarker.createFromOptions(fileset, {
          baseOptions: {
            modelAssetPath: '/mediapipe/hand_landmarker.task',
            delegate: 'CPU',
          },
          runningMode: 'VIDEO',
          numHands: 2,
          minHandDetectionConfidence: 0.45,
          minHandPresenceConfidence: 0.4,
          minTrackingConfidence: 0.35,
        });
      }

      if (this.disposed) {
        landmarker.close();
        return;
      }

      this.handLandmarker = landmarker;
      if (this.enabled && !xb.core.renderer.xr.isPresenting) {
        this.setSource('mediapipe-vision');
      }
    } catch (err) {
      this.setSource(
        'unavailable',
        err instanceof Error
          ? err.message
          : 'MediaPipe HandLandmarker model could not be loaded.'
      );
    } finally {
      this.isInitializingMediaPipe = false;
    }
  }

  override update(): void {
    if (!this.enabled) return;

    const now = performance.now();

    // Priority 1: Native WebXR Hand Tracking (when in immersive-ar session with hand-tracking)
    if (xb.core.renderer.xr.isPresenting && xb.user.hands) {
      const xrHands = this.extractWebXRHands();
      if (xrHands.length > 0) {
        this.recordTrackingTick(now);
        this.latestHands = xrHands;
        if (this.source !== 'webxr-hands') {
          this.setSource('webxr-hands');
        }
        this.bus.emit('hands:landmarks', {
          hands: xrHands,
          trackingFps: this.measuredFps,
        });
        return;
      }
    }

    // Priority 2: MediaPipe Tasks Vision camera-based 21-landmark hand tracking
    const video = this.cameraPassthrough.getVideoElement();
    if (
      !this.handLandmarker ||
      !video ||
      video.readyState < 2 ||
      video.videoWidth === 0 ||
      video.videoHeight === 0
    ) {
      return;
    }

    // Avoid duplicate inference on same video frame; cap inference rate to keep GPU free
    if (
      video.currentTime === this.lastVideoTime ||
      now - this.lastInferTimestamp < 16
    ) {
      return;
    }

    this.lastVideoTime = video.currentTime;
    this.lastInferTimestamp = now;

    try {
      const result = this.handLandmarker.detectForVideo(video, now);
      this.recordTrackingTick(now);
      if (this.source !== 'mediapipe-vision') {
        this.setSource('mediapipe-vision');
      }

      const tracked: TrackedHandData[] = [];
      const count = result.landmarks?.length ?? 0;
      const mirrorX = this.cameraPassthrough.getFacingMode() === 'user';
      const seenSlots = new Set<'left' | 'right'>();
      const nextPinchState = { left: false, right: false };

      for (let i = 0; i < count; i++) {
        const lmList = result.landmarks[i];
        const worldLmList = result.worldLandmarks?.[i];
        const handednessCategory =
          result.handednesses?.[i]?.[0]?.categoryName?.toLowerCase();
        const confidence = result.handednesses?.[i]?.[0]?.score ?? 0.8;

        // Flip anatomical handedness when front webcam is horizontally mirrored
        const rawHandedness: 'left' | 'right' =
          handednessCategory === 'left' ? 'left' : 'right';
        let handedness: 'left' | 'right' = mirrorX
          ? rawHandedness === 'left'
            ? 'right'
            : 'left'
          : rawHandedness;

        // Prevent two detected hands from colliding into the same slot on profile ambiguity
        if (seenSlots.has(handedness)) {
          handedness = handedness === 'left' ? 'right' : 'left';
        }
        seenSlots.add(handedness);

        const rawLandmarks3D = this.projectMediaPipeHandToWorld(
          lmList,
          worldLmList,
          video.videoWidth / Math.max(1, video.videoHeight),
          mirrorX
        );
        if (rawLandmarks3D.length !== 21) continue;

        const stabilized = stabilizeHandLandmarks(
          rawLandmarks3D,
          this.kinematicMemory[handedness],
          now,
          confidence
        );
        this.kinematicMemory[handedness] = stabilized.memory;

        const pinch = computePinchWithHysteresis(
          stabilized.landmarks[4],
          stabilized.landmarks[8],
          this.prevPinchState[handedness],
          0.044,
          0.062
        );
        nextPinchState[handedness] = pinch.isPinching;
        tracked.push({
          handedness,
          source: 'mediapipe',
          landmarks: stabilized.landmarks,
          isPinching: pinch.isPinching,
          pinchStrength: pinch.strength,
          pinchPoint: pinch.midpoint,
          confidence,
        });
      }

      // Predict momentarily occluded/dropped hands using wrist velocity & anatomy
      for (const side of ['left', 'right'] as const) {
        if (seenSlots.has(side)) continue;
        const mem = this.kinematicMemory[side];
        if (!mem) continue;
        const predicted = predictHandDuringDropout(mem, now, 240);
        if (predicted) {
          const pinch = computePinchWithHysteresis(
            predicted[4],
            predicted[8],
            this.prevPinchState[side],
            0.044,
            0.062
          );
          nextPinchState[side] = pinch.isPinching;
          tracked.push({
            handedness: side,
            source: 'mediapipe',
            landmarks: predicted,
            isPinching: pinch.isPinching,
            pinchStrength: pinch.strength,
            pinchPoint: pinch.midpoint,
            confidence: 0.45,
          });
        } else {
          this.kinematicMemory[side] = null;
        }
      }

      this.prevPinchState = nextPinchState;

      this.latestHands = tracked;
      this.bus.emit('hands:landmarks', {
        hands: tracked,
        trackingFps: this.measuredFps,
      });
    } catch {
      // Skip transient frame inference error
    }
  }

  private extractWebXRHands(): TrackedHandData[] {
    const handsObj = xb.user.hands;
    if (!handsObj) return [];
    const results: TrackedHandData[] = [];

    const specs: Array<{ idx: xb.Handedness; label: 'left' | 'right' }> = [
      { idx: xb.Handedness.LEFT, label: 'left' },
      { idx: xb.Handedness.RIGHT, label: 'right' },
    ];

    for (const spec of specs) {
      const xrHand = handsObj.hands[spec.idx];
      if (!xrHand || !xrHand.joints) continue;
      const wrist = xrHand.joints['wrist'];
      if (!wrist || !wrist.visible) continue;

      const landmarks: Landmark3D[] = [];
      let valid = true;
      for (const jName of WEBXR_JOINT_ORDER) {
        const joint = xrHand.joints[jName];
        if (!joint) {
          valid = false;
          break;
        }
        joint.getWorldPosition(this.tmpVec);
        landmarks.push({
          x: this.tmpVec.x,
          y: this.tmpVec.y,
          z: this.tmpVec.z,
        });
      }
      if (!valid || landmarks.length !== 21) continue;

      const pinch = computePinchState(landmarks[4], landmarks[8], 0.028);
      results.push({
        handedness: spec.label,
        source: 'webxr',
        landmarks,
        isPinching: pinch.isPinching,
        pinchStrength: pinch.strength,
        pinchPoint: pinch.midpoint,
        confidence: 1.0,
      });
    }

    return results;
  }

  private projectMediaPipeHandToWorld(
    imageLandmarks: Array<{ x: number; y: number; z: number }>,
    worldLandmarks: Array<{ x: number; y: number; z: number }> | undefined,
    videoAspect: number,
    mirrorX: boolean
  ): Landmark3D[] {
    if (imageLandmarks.length < 21) return [];

    const fovDeg = xb.camera.fov || 75;
    const viewportAspect = xb.camera.aspect || videoAspect;

    // Derive exact perspective depth so worldLandmarks metric size matches video pixels 1:1
    const baseDepthMeters = computeScaleMatchedHandDepth({
      imageLandmarks,
      worldLandmarks,
      fovDeg,
      viewportAspect,
      videoAspect,
    });

    const useMetricWorld = Boolean(worldLandmarks && worldLandmarks.length >= 21);
    const w0 = useMetricWorld ? worldLandmarks![0] : null;
    const wristImg = imageLandmarks[0];
    const out: Landmark3D[] = [];

    for (let i = 0; i < 21; i++) {
      const il = imageLandmarks[i];
      // Preserve true 3D finger depth relative to wrist while anchoring (X, Y)
      // directly along each joint's pixel ray so the 3D rig fits 1:1 over the video hand.
      const deltaZ =
        useMetricWorld && w0
          ? THREE.MathUtils.clamp(worldLandmarks![i].z - w0.z, -0.16, 0.16)
          : THREE.MathUtils.clamp((il.z - wristImg.z) * 0.35, -0.16, 0.16);
      const jointDepth = Math.max(0.18, baseDepthMeters + deltaZ);

      const projected = projectNormalizedLandmarkToCameraSpace({
        normX: il.x,
        normY: il.y,
        depthMeters: jointDepth,
        fovDeg,
        viewportAspect,
        videoAspect,
        mirrorX,
      });

      this.tmpVec
        .set(projected.x, projected.y, projected.z)
        .applyMatrix4(xb.camera.matrixWorld);
      out.push({
        x: this.tmpVec.x,
        y: this.tmpVec.y,
        z: this.tmpVec.z,
      });
    }

    return out;
  }

  private recordTrackingTick(now: number): void {
    this.inferTimestamps.push(now);
    const cutoff = now - 1000;
    while (this.inferTimestamps.length > 0 && this.inferTimestamps[0] < cutoff) {
      this.inferTimestamps.shift();
    }
    this.measuredFps = this.inferTimestamps.length;
  }

  private setSource(source: HandTrackingSource, errorMessage?: string): void {
    this.source = source;
    this.bus.emit('hands:source', { source, errorMessage });
  }

  override dispose(): void {
    this.disposed = true;
    this.handLandmarker?.close();
    this.handLandmarker = null;
  }
}
