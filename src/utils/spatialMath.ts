import type { ConnectionQuality, Landmark3D } from '../types/xr';

export interface CurvedMonitorMeshData {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  indices: Uint16Array;
  arcAngleRad: number;
  radiusMeters: number;
}

/**
 * Generates vertex positions, normals, UVs, and triangle indices for a virtual
 * monitor surface that smoothly transitions between flat (curvature = 0) and
 * ergonomically wraparound cylindrical (curvature in (0, 1]).
 */
export function buildCurvedMonitorMeshData(
  widthMeters: number,
  heightMeters: number,
  curvature: number,
  segmentsX = 40,
  segmentsY = 4
): CurvedMonitorMeshData {
  const clampedCurvature = Math.max(0, Math.min(1, curvature));
  const cols = Math.max(1, Math.floor(segmentsX));
  const rows = Math.max(1, Math.floor(segmentsY));
  const vertexCount = (cols + 1) * (rows + 1);

  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const indices = new Uint16Array(cols * rows * 6);

  // Max wraparound sweep angle is 95 degrees at curvature = 1.0
  const maxArcRad = (95 * Math.PI) / 180;
  const arcAngleRad = clampedCurvature * maxArcRad;
  const isFlat = arcAngleRad < 0.002;
  const radiusMeters = isFlat ? Infinity : widthMeters / arcAngleRad;

  let vIdx = 0;
  for (let iy = 0; iy <= rows; iy++) {
    const v = iy / rows;
    const y = (v - 0.5) * heightMeters;

    for (let ix = 0; ix <= cols; ix++) {
      const u = ix / cols;
      let x: number;
      let z: number;
      let nx: number;
      let nz: number;

      if (isFlat) {
        x = (u - 0.5) * widthMeters;
        z = 0;
        nx = 0;
        nz = 1;
      } else {
        // Angle sweeps from -arc/2 to +arc/2, wrapping toward viewer (+Z)
        const theta = (u - 0.5) * arcAngleRad;
        x = radiusMeters * Math.sin(theta);
        z = radiusMeters * (1 - Math.cos(theta));
        nx = -Math.sin(theta);
        nz = Math.cos(theta);
      }

      const pOffset = vIdx * 3;
      positions[pOffset] = x;
      positions[pOffset + 1] = y;
      positions[pOffset + 2] = z;

      normals[pOffset] = nx;
      normals[pOffset + 1] = 0;
      normals[pOffset + 2] = nz;

      const uvOffset = vIdx * 2;
      uvs[uvOffset] = u;
      uvs[uvOffset + 1] = v;

      vIdx++;
    }
  }

  let iIdx = 0;
  for (let iy = 0; iy < rows; iy++) {
    for (let ix = 0; ix < cols; ix++) {
      const a = iy * (cols + 1) + ix;
      const b = a + 1;
      const c = (iy + 1) * (cols + 1) + ix;
      const d = c + 1;

      indices[iIdx++] = a;
      indices[iIdx++] = b;
      indices[iIdx++] = d;

      indices[iIdx++] = a;
      indices[iIdx++] = d;
      indices[iIdx++] = c;
    }
  }

  return {
    positions,
    normals,
    uvs,
    indices,
    arcAngleRad,
    radiusMeters,
  };
}

/**
 * Evaluates a point along the curved monitor surface for placing bezel edges
 * or corner handles without intersecting the video quad.
 */
export function evaluateMonitorSurfacePoint(
  u: number,
  v: number,
  widthMeters: number,
  heightMeters: number,
  curvature: number
): { x: number; y: number; z: number; yawRad: number } {
  const clampedCurvature = Math.max(0, Math.min(1, curvature));
  const maxArcRad = (95 * Math.PI) / 180;
  const arcAngleRad = clampedCurvature * maxArcRad;
  const y = (v - 0.5) * heightMeters;

  if (arcAngleRad < 0.002) {
    return {
      x: (u - 0.5) * widthMeters,
      y,
      z: 0,
      yawRad: 0,
    };
  }

  const radius = widthMeters / arcAngleRad;
  const theta = (u - 0.5) * arcAngleRad;
  return {
    x: radius * Math.sin(theta),
    y,
    z: radius * (1 - Math.cos(theta)),
    yawRad: -theta,
  };
}

export interface QuaternionTuple {
  x: number;
  y: number;
  z: number;
  w: number;
}

/**
 * Converts W3C DeviceOrientationEvent Euler angles (degrees) + screen orientation
 * angle into a normalized Three.js camera orientation quaternion.
 * Follows the W3C / Three.js DeviceOrientationControls convention (YXZ intrinsic,
 * -PI/2 X rotation to align upright screen with -Z forward, plus screen roll).
 */
export function computeDeviceOrientationQuaternion(
  alphaDeg: number,
  betaDeg: number,
  gammaDeg: number,
  screenOrientationDeg = 0
): QuaternionTuple {
  const degToRad = Math.PI / 180;
  const alpha = alphaDeg * degToRad; // Z
  const beta = betaDeg * degToRad; // X'
  const gamma = gammaDeg * degToRad; // Y''
  const orient = screenOrientationDeg * degToRad;

  // Euler YXZ: (beta, alpha, -gamma)
  const qEuler = eulerYXZToQuat(beta, alpha, -gamma);
  // Rotate -90 deg around X so camera looks out the back of the phone
  const q1 = { x: -Math.SQRT1_2, y: 0, z: 0, w: Math.SQRT1_2 };
  // Compensate for screen rotation around Z
  const halfOrient = -orient * 0.5;
  const q0 = { x: 0, y: 0, z: Math.sin(halfOrient), w: Math.cos(halfOrient) };

  return normalizeQuat(multiplyQuat(multiplyQuat(qEuler, q1), q0));
}

function eulerYXZToQuat(x: number, y: number, z: number): QuaternionTuple {
  const c1 = Math.cos(x / 2);
  const c2 = Math.cos(y / 2);
  const c3 = Math.cos(z / 2);
  const s1 = Math.sin(x / 2);
  const s2 = Math.sin(y / 2);
  const s3 = Math.sin(z / 2);

  return {
    x: s1 * c2 * c3 + c1 * s2 * s3,
    y: c1 * s2 * c3 - s1 * c2 * s3,
    z: c1 * c2 * s3 - s1 * s2 * c3,
    w: c1 * c2 * c3 + s1 * s2 * s3,
  };
}

function multiplyQuat(a: QuaternionTuple, b: QuaternionTuple): QuaternionTuple {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  };
}

function normalizeQuat(q: QuaternionTuple): QuaternionTuple {
  const len = Math.hypot(q.x, q.y, q.z, q.w) || 1;
  return {
    x: q.x / len,
    y: q.y / len,
    z: q.z / len,
    w: q.w / len,
  };
}

export interface PinchEvaluation {
  isPinching: boolean;
  distanceMeters: number;
  strength: number;
  midpoint: Landmark3D;
}

export function computePinchState(
  thumbTip: Landmark3D,
  indexTip: Landmark3D,
  thresholdMeters = 0.032
): PinchEvaluation {
  const dx = thumbTip.x - indexTip.x;
  const dy = thumbTip.y - indexTip.y;
  const dz = thumbTip.z - indexTip.z;
  const distanceMeters = Math.hypot(dx, dy, dz);
  const maxDist = thresholdMeters * 2.5;
  const strength = Math.max(
    0,
    Math.min(1, 1 - (distanceMeters - thresholdMeters * 0.5) / maxDist)
  );
  return {
    isPinching: distanceMeters <= thresholdMeters,
    distanceMeters,
    strength,
    midpoint: {
      x: (thumbTip.x + indexTip.x) * 0.5,
      y: (thumbTip.y + indexTip.y) * 0.5,
      z: (thumbTip.z + indexTip.z) * 0.5,
    },
  };
}

export function computePinchWithHysteresis(
  thumbTip: Landmark3D,
  indexTip: Landmark3D,
  wasPinching: boolean,
  engageThresholdMeters = 0.042,
  releaseThresholdMeters = 0.058
): PinchEvaluation {
  const base = computePinchState(thumbTip, indexTip, engageThresholdMeters);
  const threshold = wasPinching ? releaseThresholdMeters : engageThresholdMeters;
  return {
    ...base,
    isPinching: base.distanceMeters <= threshold,
  };
}

/**
 * Projects normalized [0, 1] webcam/camera coordinates into Three.js camera-local
 * 3D coordinates, compensating accurately for CSS `object-cover` cropping and
 * optional horizontal mirroring (front webcam selfie mirror).
 */
export function projectNormalizedLandmarkToCameraSpace(params: {
  normX: number;
  normY: number;
  depthMeters: number;
  fovDeg: number;
  viewportAspect: number;
  videoAspect: number;
  mirrorX?: boolean;
}): Landmark3D {
  const safeViewportAspect = Math.max(0.2, params.viewportAspect || 1);
  const safeVideoAspect = Math.max(0.2, params.videoAspect || safeViewportAspect);
  const effectiveX = params.mirrorX ? 1 - params.normX : params.normX;

  const halfHeightFov = Math.tan(((params.fovDeg || 75) * Math.PI) / 360) * params.depthMeters;
  const halfWidthFov = halfHeightFov * safeViewportAspect;

  let x: number;
  let y: number;

  if (safeVideoAspect >= safeViewportAspect) {
    // object-cover fits video height to viewport height and crops horizontally
    y = (0.5 - params.normY) * 2 * halfHeightFov;
    x = (effectiveX - 0.5) * 2 * halfHeightFov * safeVideoAspect;
  } else {
    // object-cover fits video width to viewport width and crops vertically
    x = (effectiveX - 0.5) * 2 * halfWidthFov;
    y = (0.5 - params.normY) * 2 * (halfWidthFov / safeVideoAspect);
  }

  return {
    x,
    y,
    z: -params.depthMeters,
  };
}

export function computeConnectionQuality(params: {
  connected: boolean;
  latencyMs: number;
  packetLossPercent: number;
  actualFps: number;
  targetFps: number;
}): ConnectionQuality {
  if (!params.connected) return 'offline';
  const fpsRatio = params.targetFps > 0 ? params.actualFps / params.targetFps : 1;

  if (
    params.latencyMs <= 18 &&
    params.packetLossPercent < 0.5 &&
    fpsRatio >= 0.8
  ) {
    return 'excellent';
  }
  if (
    params.latencyMs <= 40 &&
    params.packetLossPercent < 2.0 &&
    fpsRatio >= 0.6
  ) {
    return 'good';
  }
  if (params.latencyMs <= 85 && params.packetLossPercent < 5.0) {
    return 'fair';
  }
  return 'poor';
}

export function getTargetDimensionsForPreset(
  preset: '1080p' | '1440p' | '4k' | 'native'
): { width: number; height: number } {
  switch (preset) {
    case '1080p':
      return { width: 1920, height: 1080 };
    case '1440p':
      return { width: 2560, height: 1440 };
    case '4k':
      return { width: 3840, height: 2160 };
    case 'native':
      return { width: 3840, height: 2160 };
  }
}

export function detectSoftwareWebGL(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}
