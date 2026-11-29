import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCurvedMonitorMeshData,
  computeConnectionQuality,
  computeDeviceOrientationQuaternion,
  computePinchState,
  computePinchWithHysteresis,
  evaluateMonitorSurfacePoint,
  getTargetDimensionsForPreset,
  projectNormalizedLandmarkToCameraSpace,
} from './spatialMath';

test('buildCurvedMonitorMeshData builds flat plane when curvature is 0', () => {
  const mesh = buildCurvedMonitorMeshData(2.0, 1.0, 0, 8, 2);
  assert.equal(mesh.radiusMeters, Infinity);
  assert.equal(mesh.arcAngleRad, 0);
  assert.equal(mesh.positions.length, 9 * 3 * 3);
  // Every vertex Z must be 0 on a flat screen
  for (let i = 2; i < mesh.positions.length; i += 3) {
    assert.equal(mesh.positions[i], 0);
  }
});

test('buildCurvedMonitorMeshData wraps edges toward +Z viewer when curvature > 0', () => {
  const width = 2.0;
  const mesh = buildCurvedMonitorMeshData(width, 1.0, 0.8, 10, 1);
  assert.ok(mesh.arcAngleRad > 0.5);
  assert.ok(Number.isFinite(mesh.radiusMeters));

  // Center vertex (ix = 5) sits at z = 0, edge vertices (ix = 0, 10) curve forward (+Z)
  const leftEdgeZ = mesh.positions[2];
  const centerZ = mesh.positions[5 * 3 + 2];
  const rightEdgeZ = mesh.positions[10 * 3 + 2];
  assert.ok(Math.abs(centerZ) < 1e-6);
  assert.ok(leftEdgeZ > 0.05);
  assert.ok(Math.abs(leftEdgeZ - rightEdgeZ) < 1e-5);
});

test('evaluateMonitorSurfacePoint matches mesh endpoints', () => {
  const left = evaluateMonitorSurfacePoint(0, 0.5, 2.4, 1.35, 0.5);
  const right = evaluateMonitorSurfacePoint(1, 0.5, 2.4, 1.35, 0.5);
  assert.ok(left.x < 0);
  assert.ok(right.x > 0);
  assert.ok(Math.abs(left.z - right.z) < 1e-5);
  assert.ok(left.yawRad > 0);
  assert.ok(right.yawRad < 0);
});

test('computeDeviceOrientationQuaternion returns unit quaternion', () => {
  const q = computeDeviceOrientationQuaternion(45, 90, 0, 0);
  const norm = Math.hypot(q.x, q.y, q.z, q.w);
  assert.ok(Math.abs(norm - 1) < 1e-6);
});

test('computePinchState detects pinch within threshold and computes midpoint', () => {
  const active = computePinchState(
    { x: 0.1, y: 0.2, z: -0.5 },
    { x: 0.11, y: 0.21, z: -0.5 },
    0.032
  );
  assert.equal(active.isPinching, true);
  assert.ok(active.strength > 0.5);
  assert.ok(Math.abs(active.midpoint.x - 0.105) < 1e-6);

  const open = computePinchState(
    { x: 0.0, y: 0.0, z: -0.5 },
    { x: 0.1, y: 0.0, z: -0.5 },
    0.032
  );
  assert.equal(open.isPinching, false);
});

test('computePinchWithHysteresis prevents release flicker between engage and release thresholds', () => {
  const thumb = { x: 0, y: 0, z: -0.5 };
  const indexMid = { x: 0.048, y: 0, z: -0.5 };
  assert.equal(computePinchWithHysteresis(thumb, indexMid, false, 0.042, 0.058).isPinching, false);
  assert.equal(computePinchWithHysteresis(thumb, indexMid, true, 0.042, 0.058).isPinching, true);
});

test('projectNormalizedLandmarkToCameraSpace mirrors X and preserves object-cover framing', () => {
  const unmirrored = projectNormalizedLandmarkToCameraSpace({
    normX: 0.25,
    normY: 0.5,
    depthMeters: 0.6,
    fovDeg: 90,
    viewportAspect: 16 / 9,
    videoAspect: 16 / 9,
    mirrorX: false,
  });
  const mirrored = projectNormalizedLandmarkToCameraSpace({
    normX: 0.25,
    normY: 0.5,
    depthMeters: 0.6,
    fovDeg: 90,
    viewportAspect: 16 / 9,
    videoAspect: 16 / 9,
    mirrorX: true,
  });
  assert.ok(unmirrored.x < 0);
  assert.ok(Math.abs(unmirrored.x + mirrored.x) < 1e-6);
  assert.equal(mirrored.z, -0.6);
});

test('computeConnectionQuality classifies latency, loss, and fps tiers accurately', () => {
  assert.equal(
    computeConnectionQuality({
      connected: false,
      latencyMs: 5,
      packetLossPercent: 0,
      actualFps: 120,
      targetFps: 120,
    }),
    'offline'
  );
  assert.equal(
    computeConnectionQuality({
      connected: true,
      latencyMs: 8,
      packetLossPercent: 0.1,
      actualFps: 118,
      targetFps: 120,
    }),
    'excellent'
  );
  assert.equal(
    computeConnectionQuality({
      connected: true,
      latencyMs: 32,
      packetLossPercent: 1.0,
      actualFps: 90,
      targetFps: 120,
    }),
    'good'
  );
  assert.equal(
    computeConnectionQuality({
      connected: true,
      latencyMs: 140,
      packetLossPercent: 8.0,
      actualFps: 24,
      targetFps: 120,
    }),
    'poor'
  );
});

test('getTargetDimensionsForPreset maps presets to expected pixel resolutions', () => {
  assert.deepEqual(getTargetDimensionsForPreset('1080p'), {
    width: 1920,
    height: 1080,
  });
  assert.deepEqual(getTargetDimensionsForPreset('4k'), {
    width: 3840,
    height: 2160,
  });
});
