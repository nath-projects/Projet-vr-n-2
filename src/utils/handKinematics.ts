import type { Landmark3D } from '../types/xr';

const BONE_CONNECTIONS: Array<[number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [0, 9], [9, 10], [10, 11], [11, 12],
  [0, 13], [13, 14], [14, 15], [15, 16],
  [0, 17], [17, 18], [18, 19], [19, 20],
];

const FINGER_CHAINS: Array<number[]> = [
  [1, 2, 3, 4],
  [5, 6, 7, 8],
  [9, 10, 11, 12],
  [13, 14, 15, 16],
  [17, 18, 19, 20],
];

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface PalmBasis {
  origin: Vec3;
  right: Vec3;
  up: Vec3;
  normal: Vec3;
  facingCameraScore: number; // 0 = edge-on/sideways, 1 = flat facing camera
}

export interface HandKinematicMemory {
  smoothedWorld: Landmark3D[];
  wristVelocity: Vec3;
  learnedBoneLengths: number[];
  palmLocalPose: Vec3[]; // 21 landmarks stored in palm-local basis
  lastBasis: PalmBasis;
  lastUpdateMs: number;
  consecutivePredictedFrames: number;
}

/**
 * Computes the apparent scale-matched depth in meters so that MediaPipe's
 * metric `worldLandmarks` span matches the 2D `imageLandmarks` span in the
 * renderer's perspective frustum, invariant to hand tilt/foreshortening.
 */
export function computeScaleMatchedHandDepth(params: {
  imageLandmarks: Array<{ x: number; y: number }>;
  worldLandmarks: Array<{ x: number; y: number; z: number }> | undefined;
  fovDeg: number;
  viewportAspect: number;
  videoAspect: number;
}): number {
  const { imageLandmarks, worldLandmarks, fovDeg, viewportAspect, videoAspect } = params;
  if (imageLandmarks.length < 21) return 0.55;

  const safeViewportAspect = Math.max(0.2, viewportAspect || 1);
  const safeVideoAspect = Math.max(0.2, videoAspect || safeViewportAspect);
  const tanHalfFov = Math.tan(((fovDeg || 75) * Math.PI) / 360);

  // Measure apparent 2D bone span in normalized viewport height units (object-cover aware)
  const scaleX =
    safeVideoAspect >= safeViewportAspect
      ? safeVideoAspect
      : safeViewportAspect;
  const scaleY =
    safeVideoAspect >= safeViewportAspect
      ? 1
      : safeViewportAspect / safeVideoAspect;

  let imgBoneSum = 0;
  let world2DBoneSum = 0;

  if (worldLandmarks && worldLandmarks.length >= 21) {
    for (let i = 0; i < BONE_CONNECTIONS.length; i++) {
      const [a, b] = BONE_CONNECTIONS[i];
      // Weight thumb + index higher so depth doesn't pulse when rear fingers occlude
      const w = i < 8 ? 1.5 : 0.7;
      const ia = imageLandmarks[a];
      const ib = imageLandmarks[b];
      const dxImg = (ib.x - ia.x) * scaleX;
      const dyImg = (ib.y - ia.y) * scaleY;
      imgBoneSum += Math.hypot(dxImg, dyImg) * w;

      const wa = worldLandmarks[a];
      const wb = worldLandmarks[b];
      world2DBoneSum += Math.hypot(wb.x - wa.x, wb.y - wa.y) * w;
    }

    if (imgBoneSum > 0.04 && world2DBoneSum > 0.03) {
      // Total normalized height of all bones at depth D = (2 * D * tanHalfFov) * imgBoneSum
      // Setting that equal to world2DBoneSum guarantees 1:1 visual scale!
      const rawDepth = world2DBoneSum / (2 * tanHalfFov * imgBoneSum);
      return clamp(rawDepth, 0.24, 1.15);
    }
  }

  // Fallback when worldLandmarks are absent: use palm span (0 -> 9) ~ 0.095m
  const w = imageLandmarks[0];
  const m = imageLandmarks[9];
  const palmSpan = Math.hypot((m.x - w.x) * scaleX, (m.y - w.y) * scaleY);
  const fallbackDepth = 0.095 / (2 * tanHalfFov * Math.max(0.05, palmSpan));
  return clamp(fallbackDepth, 0.24, 1.15);
}

/**
 * Computes an orthonormal anatomical coordinate frame on the palm:
 * - origin: wrist (0)
 * - up: wrist (0) -> middle MCP (9)
 * - right: across knuckles index MCP (5) <-> pinky MCP (17)
 * - normal: perpendicular to palm plane (facingCameraScore = |normal.z|)
 */
export function computePalmBasis(landmarks: Landmark3D[]): PalmBasis {
  const wrist = landmarks[0];
  const indexMcp = landmarks[5];
  const midMcp = landmarks[9];
  const pinkyMcp = landmarks[17];

  const up = normalize(sub(midMcp, wrist), { x: 0, y: 1, z: 0 });
  const across = normalize(sub(indexMcp, pinkyMcp), { x: 1, y: 0, z: 0 });

  // Palm normal perpendicular to up and across
  let normal = normalize(cross(across, up), { x: 0, y: 0, z: 1 });
  // Re-orthogonalize right vector so (right, up, normal) is strictly orthonormal
  const right = normalize(cross(up, normal), { x: 1, y: 0, z: 0 });
  normal = normalize(cross(right, up), { x: 0, y: 0, z: 1 });

  return {
    origin: { ...wrist },
    right,
    up,
    normal,
    facingCameraScore: Math.abs(normal.z),
  };
}

/**
 * Stabilizes raw 21-landmark hand predictions using human hand anatomy:
 * 1. Learns stable bone lengths from clear frontal frames (facingCameraScore > 0.45).
 * 2. Detects sideways/edge-on hand orientation (facingCameraScore < 0.40) where
 *    rear fingers (middle/ring/pinky) become occluded behind the thumb/index.
 * 3. Propagates a rigid anatomical palm frame anchored to visible wrist->indexMcp
 *    so occluded pinky/ring glitches cannot twist or collapse the hand rig.
 */
export function stabilizeHandLandmarks(
  rawLandmarks: Landmark3D[],
  memory: HandKinematicMemory | null,
  nowMs: number,
  handednessConfidence = 0.85
): { landmarks: Landmark3D[]; memory: HandKinematicMemory; palmFacingScore: number } {
  if (rawLandmarks.length !== 21) {
    throw new Error('Expected 21 hand landmarks');
  }

  const working = rawLandmarks.map((p) => ({ ...p }));
  const rawBasis = computePalmBasis(working);

  if (!memory || nowMs - memory.lastUpdateMs > 400) {
    const learnedBoneLengths = BONE_CONNECTIONS.map(([a, b]) =>
      dist(working[a], working[b])
    );
    const palmLocalPose = working.map((pt) => toPalmLocal(pt, rawBasis));
    return {
      landmarks: working,
      palmFacingScore: rawBasis.facingCameraScore,
      memory: {
        smoothedWorld: working.map((p) => ({ ...p })),
        wristVelocity: { x: 0, y: 0, z: 0 },
        learnedBoneLengths,
        palmLocalPose,
        lastBasis: rawBasis,
        lastUpdateMs: nowMs,
        consecutivePredictedFrames: 0,
      },
    };
  }

  const dtSec = clamp((nowMs - memory.lastUpdateMs) / 1000, 0.008, 0.12);

  // Detect sideways / edge-on orientation either from palm normal or collapsed pinky/index span
  const prevPalmWidth = dist(memory.smoothedWorld[5], memory.smoothedWorld[17]);
  const curPalmWidth = dist(working[5], working[17]);
  const widthCollapseRatio = prevPalmWidth > 0.01 ? curPalmWidth / prevPalmWidth : 1;
  const effectiveFacingScore = Math.min(
    rawBasis.facingCameraScore,
    clamp(widthCollapseRatio * 0.75, 0, 1)
  );
  const isSideways = effectiveFacingScore < 0.4;

  // Build an anatomically coherent palm basis:
  // When sideways, pinky (17) & middle (9) are often occluded behind thumb/index, so
  // align the previous stable palm frame with the visible wrist(0)->indexMcp(5) anchor
  // instead of letting occluded pinky noise flip the palm plane.
  const basis: PalmBasis = isSideways
    ? buildSidewaysPalmBasis(working, memory, rawBasis, effectiveFacingScore)
    : rawBasis;

  // Update learned anatomical bone lengths only when the palm is clearly visible
  const learnedBoneLengths = [...memory.learnedBoneLengths];
  if (effectiveFacingScore > 0.48 && handednessConfidence > 0.65) {
    for (let i = 0; i < BONE_CONNECTIONS.length; i++) {
      const [a, b] = BONE_CONNECTIONS[i];
      const measured = dist(working[a], working[b]);
      if (measured > 0.008 && measured < 0.16) {
        learnedBoneLengths[i] = lerp(learnedBoneLengths[i], measured, 0.18);
      }
    }
  }

  // Smooth wrist & measure velocity for short-term predictive hold
  const prevWrist = memory.smoothedWorld[0];
  const rawWristVel = {
    x: (working[0].x - prevWrist.x) / dtSec,
    y: (working[0].y - prevWrist.y) / dtSec,
    z: (working[0].z - prevWrist.z) / dtSec,
  };
  const wristVelocity = {
    x: lerp(memory.wristVelocity.x, clamp(rawWristVel.x, -2.5, 2.5), 0.45),
    y: lerp(memory.wristVelocity.y, clamp(rawWristVel.y, -2.5, 2.5), 0.45),
    z: lerp(memory.wristVelocity.z, clamp(rawWristVel.z, -2.5, 2.5), 0.45),
  };

  const stabilized = working.map((p) => ({ ...p }));

  // When hand turns sideways (thumb facing camera, other fingers occluded behind it),
  // stabilize occluded fingers in the palm's local coordinate frame so they rotate cleanly
  // with the hand instead of collapsing or jumping wildly.
  if (isSideways) {
    // Thumb (1..4) and index (5..8) stay primarily driven by live detection (pinch responsive),
    // while middle/ring/pinky (9..20) blend toward their preserved palm-local posture
    // proportional to how edge-on the hand is.
    const occlusionSeverity = clamp((0.4 - effectiveFacingScore) / 0.28, 0, 1);

    for (let fingerIdx = 0; fingerIdx < FINGER_CHAINS.length; fingerIdx++) {
      const chain = FINGER_CHAINS[fingerIdx];
      // Thumb (0) and Index (1) stay responsive; occluded fingers (2,3,4) follow rigid palm anatomy
      const localHoldWeight =
        fingerIdx === 0
          ? 0.08 * occlusionSeverity
          : fingerIdx === 1
            ? 0.16 * occlusionSeverity
            : 0.85 * occlusionSeverity;

      for (const jIdx of chain) {
        const predictedWorld = fromPalmLocal(memory.palmLocalPose[jIdx], basis);
        stabilized[jIdx] = lerpVec(stabilized[jIdx], predictedWorld, localHoldWeight);
      }
    }
  }

  // Enforce anatomical bone-length bounds along each kinematic finger chain (root -> tip)
  for (let i = 0; i < BONE_CONNECTIONS.length; i++) {
    const [parentIdx, childIdx] = BONE_CONNECTIONS[i];
    const targetLen = learnedBoneLengths[i];
    if (targetLen <= 0.005) continue;

    const parent = stabilized[parentIdx];
    const child = stabilized[childIdx];
    const boneVec = sub(child, parent);
    const currentLen = len(boneVec);

    if (currentLen < 1e-4) {
      // Collapsed bone: restore along palm-local vector
      const fallbackDir = normalize(
        sub(
          fromPalmLocal(memory.palmLocalPose[childIdx], basis),
          fromPalmLocal(memory.palmLocalPose[parentIdx], basis)
        ),
        basis.up
      );
      stabilized[childIdx] = add(parent, scale(fallbackDir, targetLen));
    } else {
      const minLen = targetLen * 0.65;
      const maxLen = targetLen * 1.32;
      if (currentLen < minLen || currentLen > maxLen) {
        const clampedLen = clamp(currentLen, minLen, maxLen);
        const blendedLen = lerp(currentLen, clampedLen, 0.75);
        stabilized[childIdx] = add(
          parent,
          scale(boneVec, blendedLen / currentLen)
        );
      }
    }
  }

  // Velocity-spike rejection + adaptive temporal smoothing per joint
  const smoothedWorld: Landmark3D[] = [];
  for (let i = 0; i < 21; i++) {
    const prev = memory.smoothedWorld[i];
    const cur = stabilized[i];
    const jump = dist(prev, cur);

    // Responsive smoothing for wrist/thumb/index; steadier smoothing on sideways frames
    let alpha = i <= 8 ? 0.68 : isSideways ? 0.34 : 0.58;
    // If a non-wrist joint suddenly teleports > 7cm in a single frame, damp strongly
    if (i > 0 && jump > 0.07) {
      alpha = 0.2;
    }
    smoothedWorld.push(lerpVec(prev, cur, alpha));
  }

  const finalBasis = computePalmBasis(smoothedWorld);
  const nextLocalPose = smoothedWorld.map((pt, idx) => {
    const freshLocal = toPalmLocal(pt, finalBasis);
    // Update palm-local memory quickly when flat, slowly when sideways/occluded
    const memAlpha =
      !isSideways
        ? 0.55
        : idx <= 8
          ? 0.45
          : 0.08;
    return lerpVec(memory.palmLocalPose[idx], freshLocal, memAlpha);
  });

  return {
    landmarks: smoothedWorld,
    palmFacingScore: finalBasis.facingCameraScore,
    memory: {
      smoothedWorld,
      wristVelocity,
      learnedBoneLengths,
      palmLocalPose: nextLocalPose,
      lastBasis: finalBasis,
      lastUpdateMs: nowMs,
      consecutivePredictedFrames: 0,
    },
  };
}

/**
 * Constructs an anatomically stable palm basis when the hand turns edge-on / sideways
 * (e.g., thumb visible, pinky/ring occluded). Instead of trusting occluded pinky landmarks,
 * it minimally rotates the previous stable palm basis so its wrist(0)->indexMcp(5) anchor
 * matches the visible thumb-side metacarpal orientation.
 */
function buildSidewaysPalmBasis(
  working: Landmark3D[],
  memory: HandKinematicMemory,
  rawBasis: PalmBasis,
  effectiveFacingScore: number
): PalmBasis {
  const prevAnchor = normalize(
    sub(memory.smoothedWorld[5], memory.smoothedWorld[0]),
    memory.lastBasis.up
  );
  const curAnchor = normalize(sub(working[5], working[0]), prevAnchor);

  // Rotate previous basis minimally from prevAnchor -> curAnchor (Rodrigues' formula)
  const rotatedUp = rotateVecFromTo(memory.lastBasis.up, prevAnchor, curAnchor);
  const rotatedNormal = rotateVecFromTo(memory.lastBasis.normal, prevAnchor, curAnchor);

  // Allow a small blend toward rawBasis when not completely edge-on
  const rawTrust = clamp(effectiveFacingScore / 0.4, 0.05, 0.35);
  const up = normalize(lerpVec(rotatedUp, rawBasis.up, rawTrust), rotatedUp);
  let normal = normalize(
    lerpVec(rotatedNormal, rawBasis.normal, rawTrust),
    rotatedNormal
  );
  const right = normalize(cross(up, normal), memory.lastBasis.right);
  normal = normalize(cross(right, up), normal);

  return {
    origin: { ...working[0] },
    right,
    up,
    normal,
    facingCameraScore: effectiveFacingScore,
  };
}

function rotateVecFromTo(v: Vec3, fromUnit: Vec3, toUnit: Vec3): Vec3 {
  const axis = cross(fromUnit, toUnit);
  const sinAngle = len(axis);
  const cosAngle = clamp(dot(fromUnit, toUnit), -1, 1);
  if (sinAngle < 1e-5) {
    return cosAngle >= 0 ? { ...v } : scale(v, -1);
  }
  const k = scale(axis, 1 / sinAngle);
  // Rodrigues: v*cos + (k x v)*sin + k*(k.v)*(1 - cos)
  const term1 = scale(v, cosAngle);
  const term2 = scale(cross(k, v), sinAngle);
  const term3 = scale(k, dot(k, v) * (1 - cosAngle));
  return normalize(add(add(term1, term2), term3), v);
}

/**
 * Predicts hand landmarks during brief tracking dropouts (e.g., 1–8 frames while
 * rotating the hand sideways) using damped wrist momentum.
 */
export function predictHandDuringDropout(
  memory: HandKinematicMemory,
  nowMs: number,
  maxHoldMs = 240
): Landmark3D[] | null {
  const elapsedMs = nowMs - memory.lastUpdateMs;
  if (elapsedMs <= 0 || elapsedMs > maxHoldMs) return null;

  const dtSec = elapsedMs / 1000;
  const decay = Math.exp(-6 * dtSec);
  const offset = {
    x: memory.wristVelocity.x * dtSec * decay,
    y: memory.wristVelocity.y * dtSec * decay,
    z: memory.wristVelocity.z * dtSec * decay,
  };

  memory.consecutivePredictedFrames += 1;
  return memory.smoothedWorld.map((pt) => ({
    x: pt.x + offset.x,
    y: pt.y + offset.y,
    z: pt.z + offset.z,
  }));
}

function toPalmLocal(pt: Vec3, basis: PalmBasis): Vec3 {
  const rel = sub(pt, basis.origin);
  return {
    x: dot(rel, basis.right),
    y: dot(rel, basis.up),
    z: dot(rel, basis.normal),
  };
}

function fromPalmLocal(local: Vec3, basis: PalmBasis): Vec3 {
  return {
    x:
      basis.origin.x +
      basis.right.x * local.x +
      basis.up.x * local.y +
      basis.normal.x * local.z,
    y:
      basis.origin.y +
      basis.right.y * local.x +
      basis.up.y * local.y +
      basis.normal.y * local.z,
    z:
      basis.origin.z +
      basis.right.z * local.x +
      basis.up.z * local.y +
      basis.normal.z * local.z,
  };
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function add(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

function scale(v: Vec3, s: number): Vec3 {
  return { x: v.x * s, y: v.y * s, z: v.z * s };
}

function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function len(v: Vec3): number {
  return Math.hypot(v.x, v.y, v.z);
}

function dist(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function normalize(v: Vec3, fallback: Vec3): Vec3 {
  const l = len(v);
  if (l < 1e-6) return { ...fallback };
  return { x: v.x / l, y: v.y / l, z: v.z / l };
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpVec(a: Vec3, b: Vec3, t: number): Vec3 {
  return {
    x: lerp(a.x, b.x, t),
    y: lerp(a.y, b.y, t),
    z: lerp(a.z, b.z, t),
  };
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}
