import * as THREE from 'three';
import * as xb from 'xrblocks';
import type { HandVisualizationStyle, TrackedHandData } from '../types/xr';
import type { XREventBus } from './EventBus';

// 20 anatomical bone connections + 3 palm bridge links across the 21 MediaPipe/WebXR landmarks
const HAND_BONE_PAIRS: Array<[number, number]> = [
  // Thumb
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 4],
  // Index
  [0, 5],
  [5, 6],
  [6, 7],
  [7, 8],
  // Middle
  [0, 9],
  [9, 10],
  [10, 11],
  [11, 12],
  // Ring
  [0, 13],
  [13, 14],
  [14, 15],
  [15, 16],
  // Pinky
  [0, 17],
  [17, 18],
  [18, 19],
  [19, 20],
  // Metacarpal palm bridge for anatomical hand structure
  [5, 9],
  [9, 13],
  [13, 17],
];

// Anatomical radii (in meters) per joint index at standard 9.5cm palm reference
const JOINT_RADII: number[] = [
  0.0115, // 0 wrist
  0.009, 0.0075, 0.0065, 0.0058, // thumb
  0.008, 0.0068, 0.0058, 0.005, // index
  0.008, 0.0068, 0.0058, 0.005, // middle
  0.0076, 0.0065, 0.0055, 0.0048, // ring
  0.0072, 0.006, 0.0052, 0.0045, // pinky
];

interface ArticulatedHandRig {
  group: THREE.Group;
  joints: THREE.Mesh[];
  bones: THREE.Mesh[];
  wristCuff: THREE.Mesh;
  pinchHalo: THREE.Mesh;
  smoothedPoints: THREE.Vector3[];
  hasFix: boolean;
  lastSeenMs: number;
}

export class HandRigBlock extends xb.Script {
  private style: HandVisualizationStyle;
  private leftRig: ArticulatedHandRig;
  private rightRig: ArticulatedHandRig;

  private realisticJointMat: THREE.MeshStandardMaterial;
  private realisticBoneMat: THREE.MeshStandardMaterial;
  private holoJointMat: THREE.MeshPhysicalMaterial;
  private holoBoneMat: THREE.MeshPhysicalMaterial;
  private wireMat: THREE.MeshBasicMaterial;
  private pinchActiveMat: THREE.MeshBasicMaterial;

  private sharedSphereGeo: THREE.SphereGeometry;
  private sharedBoneGeo: THREE.CylinderGeometry;
  private sharedCuffGeo: THREE.CylinderGeometry;
  private sharedHaloGeo: THREE.RingGeometry;

  private readonly upAxis = new THREE.Vector3(0, 1, 0);
  private readonly boneDir = new THREE.Vector3();
  private readonly boneMid = new THREE.Vector3();
  private readonly wristAxis = new THREE.Vector3();
  private readonly tmpTarget = new THREE.Vector3();

  constructor(private bus: XREventBus, initialStyle: HandVisualizationStyle) {
    super();
    this.style = initialStyle;

    this.sharedSphereGeo = new THREE.SphereGeometry(1, 14, 12);
    this.sharedBoneGeo = new THREE.CylinderGeometry(0.78, 1.0, 1, 12, 1, false);
    this.sharedCuffGeo = new THREE.CylinderGeometry(0.025, 0.028, 0.036, 16);
    this.sharedHaloGeo = new THREE.RingGeometry(0.012, 0.018, 24);

    this.realisticJointMat = new THREE.MeshStandardMaterial({
      color: 0xd9a78b,
      roughness: 0.42,
      metalness: 0.06,
    });
    this.realisticBoneMat = new THREE.MeshStandardMaterial({
      color: 0xe3b69b,
      roughness: 0.54,
      metalness: 0.04,
    });

    this.holoJointMat = new THREE.MeshPhysicalMaterial({
      color: 0x67e8f9,
      emissive: 0x0891b2,
      emissiveIntensity: 0.65,
      roughness: 0.2,
      metalness: 0.35,
      transparent: true,
      opacity: 0.9,
    });
    this.holoBoneMat = new THREE.MeshPhysicalMaterial({
      color: 0x22d3ee,
      emissive: 0x0e7490,
      emissiveIntensity: 0.45,
      roughness: 0.25,
      metalness: 0.45,
      transparent: true,
      opacity: 0.68,
    });

    this.wireMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      wireframe: true,
      transparent: true,
      opacity: 0.85,
    });

    this.pinchActiveMat = new THREE.MeshBasicMaterial({
      color: 0x22d3ee,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });

    this.leftRig = this.createHandRig('LeftHandRig');
    this.rightRig = this.createHandRig('RightHandRig');
    this.applyMaterialStyle(this.style);
  }

  override init(): void {
    this.add(this.leftRig.group);
    this.add(this.rightRig.group);

    this.bus.on('settings:changed', (settings) => {
      if (settings.handVisualization !== this.style) {
        this.style = settings.handVisualization;
        this.applyMaterialStyle(this.style);
      }
      if (!settings.handTrackingEnabled) {
        this.leftRig.group.visible = false;
        this.rightRig.group.visible = false;
      }
    });

    this.bus.on('hands:landmarks', ({ hands }) => {
      this.ingestHands(hands);
    });
  }

  private createHandRig(name: string): ArticulatedHandRig {
    const group = new THREE.Group();
    group.name = name;
    group.visible = false;

    const joints: THREE.Mesh[] = [];
    const smoothedPoints: THREE.Vector3[] = [];
    for (let i = 0; i < 21; i++) {
      const mesh = new THREE.Mesh(this.sharedSphereGeo, this.realisticJointMat);
      const r = JOINT_RADII[i] ?? 0.008;
      mesh.scale.setScalar(r);
      joints.push(mesh);
      group.add(mesh);
      smoothedPoints.push(new THREE.Vector3());
    }

    const bones: THREE.Mesh[] = [];
    for (let b = 0; b < HAND_BONE_PAIRS.length; b++) {
      const mesh = new THREE.Mesh(this.sharedBoneGeo, this.realisticBoneMat);
      bones.push(mesh);
      group.add(mesh);
    }

    const wristCuff = new THREE.Mesh(this.sharedCuffGeo, this.realisticBoneMat);
    group.add(wristCuff);

    const pinchHalo = new THREE.Mesh(this.sharedHaloGeo, this.pinchActiveMat);
    pinchHalo.visible = false;
    group.add(pinchHalo);

    return {
      group,
      joints,
      bones,
      wristCuff,
      pinchHalo,
      smoothedPoints,
      hasFix: false,
      lastSeenMs: 0,
    };
  }

  private applyMaterialStyle(style: HandVisualizationStyle): void {
    const jointMat =
      style === 'realistic'
        ? this.realisticJointMat
        : style === 'holographic'
          ? this.holoJointMat
          : this.wireMat;
    const boneMat =
      style === 'realistic'
        ? this.realisticBoneMat
        : style === 'holographic'
          ? this.holoBoneMat
          : this.wireMat;

    for (const rig of [this.leftRig, this.rightRig]) {
      for (const j of rig.joints) j.material = jointMat;
      for (const b of rig.bones) b.material = boneMat;
      rig.wristCuff.material = boneMat;
    }
  }

  private ingestHands(hands: TrackedHandData[]): void {
    const now = performance.now();
    let seenLeft = false;
    let seenRight = false;

    for (const hand of hands) {
      const rig = hand.handedness === 'left' ? this.leftRig : this.rightRig;
      if (hand.handedness === 'left') seenLeft = true;
      else seenRight = true;

      this.updateRigPose(rig, hand, now);
    }

    if (!seenLeft && now - this.leftRig.lastSeenMs > 240) {
      this.leftRig.group.visible = false;
      this.leftRig.hasFix = false;
    }
    if (!seenRight && now - this.rightRig.lastSeenMs > 240) {
      this.rightRig.group.visible = false;
      this.rightRig.hasFix = false;
    }
  }

  private updateRigPose(
    rig: ArticulatedHandRig,
    hand: TrackedHandData,
    now: number
  ): void {
    if (hand.landmarks.length !== 21) return;

    const dt = Math.min(0.05, xb.getDeltaTime() || 0.016);
    const smoothFactor = rig.hasFix ? 1 - Math.exp(-32 * dt) : 1;

    for (let i = 0; i < 21; i++) {
      const lm = hand.landmarks[i];
      this.tmpTarget.set(lm.x, lm.y, lm.z);
      if (!rig.hasFix) {
        rig.smoothedPoints[i].copy(this.tmpTarget);
      } else {
        rig.smoothedPoints[i].lerp(this.tmpTarget, smoothFactor);
      }
      rig.joints[i].position.copy(rig.smoothedPoints[i]);
    }

    // Proportionally adapt joint & bone thickness to the observed hand scale
    const palmSpan = rig.smoothedPoints[0].distanceTo(rig.smoothedPoints[9]);
    const thicknessScale = THREE.MathUtils.clamp(palmSpan / 0.095, 0.65, 1.55);
    for (let i = 0; i < 21; i++) {
      rig.joints[i].scale.setScalar((JOINT_RADII[i] ?? 0.006) * thicknessScale);
    }

    // Orient & scale all 23 connected anatomical bone cylinders
    for (let b = 0; b < HAND_BONE_PAIRS.length; b++) {
      const [iA, iB] = HAND_BONE_PAIRS[b];
      const pA = rig.smoothedPoints[iA];
      const pB = rig.smoothedPoints[iB];
      const boneMesh = rig.bones[b];

      this.boneDir.subVectors(pB, pA);
      const length = this.boneDir.length();
      if (length < 0.002) {
        boneMesh.visible = false;
        continue;
      }
      boneMesh.visible = true;
      this.boneMid.addVectors(pA, pB).multiplyScalar(0.5);
      boneMesh.position.copy(this.boneMid);

      this.boneDir.divideScalar(length);
      boneMesh.quaternion.setFromUnitVectors(this.upAxis, this.boneDir);

      // Metacarpals/palm bones are slightly wider than distal phalanges
      const radiusA = JOINT_RADII[iA] ?? 0.006;
      const radiusB = JOINT_RADII[iB] ?? 0.005;
      const boneRadius = (radiusA + radiusB) * 0.42 * thicknessScale;
      boneMesh.scale.set(boneRadius, length, boneRadius);
    }

    // Orient wrist cuff from wrist (0) toward middle MCP (9)
    const wristPt = rig.smoothedPoints[0];
    const midMcp = rig.smoothedPoints[9];
    this.wristAxis.subVectors(midMcp, wristPt);
    if (this.wristAxis.lengthSq() > 1e-6) {
      this.wristAxis.normalize();
      rig.wristCuff.position
        .copy(wristPt)
        .addScaledVector(this.wristAxis, -0.015 * thicknessScale);
      rig.wristCuff.quaternion.setFromUnitVectors(this.upAxis, this.wristAxis);
      rig.wristCuff.scale.setScalar(thicknessScale);
      rig.wristCuff.visible = true;
    }

    // Pinch visual feedback ring between thumb tip & index tip
    if (hand.isPinching) {
      rig.pinchHalo.visible = true;
      rig.pinchHalo.position.set(
        hand.pinchPoint.x,
        hand.pinchPoint.y,
        hand.pinchPoint.z
      );
      rig.pinchHalo.scale.setScalar(1.3);
      rig.pinchHalo.lookAt(xb.camera.position);
    } else {
      rig.pinchHalo.visible = false;
    }

    rig.hasFix = true;
    rig.lastSeenMs = now;
    rig.group.visible = true;
  }

  override dispose(): void {
    this.sharedSphereGeo.dispose();
    this.sharedBoneGeo.dispose();
    this.sharedCuffGeo.dispose();
    this.sharedHaloGeo.dispose();
    this.realisticJointMat.dispose();
    this.realisticBoneMat.dispose();
    this.holoJointMat.dispose();
    this.holoBoneMat.dispose();
    this.wireMat.dispose();
    this.pinchActiveMat.dispose();
  }
}
