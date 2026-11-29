import test from 'node:test';
import assert from 'node:assert/strict';
import type { Landmark3D } from '../types/xr';
import {
  computePalmBasis,
  computeScaleMatchedHandDepth,
  predictHandDuringDropout,
  stabilizeHandLandmarks,
} from './handKinematics';

function makeFlatTestHand(scale = 1): Landmark3D[] {
  // Canonical open right hand facing camera in meters around (0, 1.6, -0.5)
  const pts: Array<[number, number, number]> = [
    [0, 0, 0], // 0 wrist
    [-0.03, 0.025, 0.005], [-0.055, 0.055, 0.008], [-0.072, 0.082, 0.01], [-0.085, 0.105, 0.012], // thumb
    [-0.032, 0.09, 0], [-0.035, 0.132, 0], [-0.037, 0.16, 0], [-0.038, 0.184, 0], // index
    [-0.008, 0.095, 0], [-0.008, 0.142, 0], [-0.008, 0.172, 0], [-0.008, 0.198, 0], // middle
    [0.016, 0.09, 0], [0.018, 0.134, 0], [0.02, 0.162, 0], [0.021, 0.185, 0], // ring
    [0.038, 0.08, 0], [0.042, 0.115, 0], [0.045, 0.138, 0], [0.047, 0.158, 0], // pinky
  ];
  return pts.map(([x, y, z]) => ({
    x: x * scale,
    y: 1.5 + y * scale,
    z: -0.5 + z * scale,
  }));
}

test('computeScaleMatchedHandDepth matches projected world span to image span', () => {
  const world = makeFlatTestHand(1);
  // Simulate a hand whose vertical span is ~0.20m occupying 0.40 of viewport height at fov=90
  const image = world.map((w) => ({
    x: 0.5 + w.x / (0.5 * (16 / 9)),
    y: 0.7 - (w.y - 1.5) / 0.5,
  }));

  const depth = computeScaleMatchedHandDepth({
    imageLandmarks: image,
    worldLandmarks: world,
    fovDeg: 90,
    viewportAspect: 16 / 9,
    videoAspect: 16 / 9,
  });

  // At fov=90 and height=0.5m, expected depth is ~0.25m (clamped >= 0.24)
  assert.ok(depth >= 0.24 && depth <= 0.35, `unexpected depth ${depth}`);
});

test('computePalmBasis detects flat vs sideways hand orientation', () => {
  const flatHand = makeFlatTestHand(1);
  const flatBasis = computePalmBasis(flatHand);
  assert.ok(flatBasis.facingCameraScore > 0.85);

  // Rotate hand 90 deg around Y (edge-on / sideways to camera)
  const sidewaysHand = flatHand.map((p) => ({
    x: p.z + 0.5,
    y: p.y,
    z: -(p.x) - 0.5,
  }));
  const sidewaysBasis = computePalmBasis(sidewaysHand);
  assert.ok(sidewaysBasis.facingCameraScore < 0.25);
});

test('stabilizeHandLandmarks preserves occluded finger lengths when turned sideways', () => {
  const flatHand = makeFlatTestHand(1);
  const frame1 = stabilizeHandLandmarks(flatHand, null, 1000, 0.95);

  // Turn sideways and corrupt pinky tip (20) to teleport far away / collapse
  const sidewaysCorrupt = flatHand.map((p) => ({
    x: p.z + 0.5,
    y: p.y,
    z: -p.x - 0.5,
  }));
  sidewaysCorrupt[20] = { x: 0.9, y: 2.2, z: -0.5 };

  const frame2 = stabilizeHandLandmarks(sidewaysCorrupt, frame1.memory, 1020, 0.6);
  const pinkyDistFromWrist = Math.hypot(
    frame2.landmarks[20].x - frame2.landmarks[0].x,
    frame2.landmarks[20].y - frame2.landmarks[0].y,
    frame2.landmarks[20].z - frame2.landmarks[0].z
  );
  // Corrupted teleportation must be clamped within realistic anatomical hand span (< 0.22m)
  assert.ok(pinkyDistFromWrist < 0.22, `pinky drifted to ${pinkyDistFromWrist}m`);
});

test('predictHandDuringDropout bridges brief tracking dropouts smoothly', () => {
  const hand = makeFlatTestHand(1);
  const f1 = stabilizeHandLandmarks(hand, null, 1000, 0.9);
  const moved = hand.map((p) => ({ ...p, x: p.x + 0.02 }));
  const f2 = stabilizeHandLandmarks(moved, f1.memory, 1020, 0.9);

  const predicted = predictHandDuringDropout(f2.memory, 1060, 240);
  assert.ok(predicted !== null);
  assert.ok(predicted[0].x > f2.landmarks[0].x);

  const expired = predictHandDuringDropout(f2.memory, 1400, 240);
  assert.equal(expired, null);
});
