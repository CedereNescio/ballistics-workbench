// Deterministic 240 Hz RK2 bore-angle convergence solver — ZERO Three.js or DOM imports.

import {
  Ammunition,
  BoreConvergenceAngles,
  MIL_TO_RAD,
  OpticProfile,
  Vec2,
} from './types.ts';
import {
  computeBoreDirection,
  computeMuzzleOrigin,
  simulateToDistancePlane,
} from './math.ts';

export interface ZeroSolveInput {
  optic: OpticProfile;
  ammunition: Ammunition;
  muzzleVelocityMs: number;
  zeroDistanceMeters: number;
  gravityMs2?: number;
  harmonicPoiShiftMil?: Vec2;
}

const ZERO_TOLERANCE_METERS = 0.0001; // 0.1 mm per SPEC.md 3.3
const MAX_ITERATIONS = 32;

/**
 * Solves bore convergence angles (pitchRad, yawRad) using the exact same
 * shared 240 Hz RK2 midpoint physics step as ProjectileSystem and DopeCalculator.
 * Zero wind, zero dispersion, zero velocity SD.
 *
 * When harmonicPoiShiftMil is provided (e.g., Arsenal re-zero with a suppressor mounted),
 * the returned base angles compensate for that harmonic shift so firing with 0/0 clicks
 * lands within 0.1 mm of (0, 0) at zeroDistanceMeters.
 */
export function solveBoreConvergenceAngles(
  input: ZeroSolveInput
): BoreConvergenceAngles {
  const {
    optic,
    ammunition,
    muzzleVelocityMs,
    zeroDistanceMeters,
    gravityMs2 = -9.81,
    harmonicPoiShiftMil = { x: 0, y: 0 },
  } = input;

  const origin = computeMuzzleOrigin(optic);
  const simSettings = {
    simplifiedNoWind: true,
    windVectorMs: { x: 0, y: 0, z: 0 },
    gravityMs2,
    maxRangeMeters: Math.max(5000, zeroDistanceMeters + 500),
    minEnergyJoules: 0.1,
  };

  // Initial geometric estimate
  const effectiveDist = Math.max(1, zeroDistanceMeters - optic.muzzleForwardOffsetMeters);
  const approxTof = effectiveDist / Math.max(10, muzzleVelocityMs);
  const approxDrop = 0.5 * Math.abs(gravityMs2) * approxTof * approxTof;

  let pitchRad = Math.atan2(optic.heightOverBoreMeters + approxDrop, effectiveDist);
  let yawRad = Math.atan2(optic.lateralOffsetMeters, effectiveDist);

  // Secant / damped Newton refinement on (pitchRad, yawRad)
  for (let iter = 0; iter < MAX_ITERATIONS; iter++) {
    const dir = computeBoreDirection(pitchRad, yawRad);
    const res = simulateToDistancePlane(
      origin,
      dir,
      muzzleVelocityMs,
      ammunition,
      zeroDistanceMeters,
      simSettings
    );

    if (!res) {
      // Fallback: pitch up slightly to ensure we reach the plane
      pitchRad += 0.005;
      continue;
    }

    const errX = res.hitPoint.x;
    const errY = res.hitPoint.y;

    if (Math.abs(errX) <= ZERO_TOLERANCE_METERS && Math.abs(errY) <= ZERO_TOLERANCE_METERS) {
      break;
    }

    // Angular correction: deltaAngle ≈ -err / effectiveDist
    const dPitch = -Math.atan2(errY, effectiveDist);
    const dYaw = -Math.atan2(errX, effectiveDist);

    pitchRad += dPitch;
    yawRad += dYaw;
  }

  return {
    pitchRad: pitchRad - harmonicPoiShiftMil.y * MIL_TO_RAD,
    yawRad: yawRad - harmonicPoiShiftMil.x * MIL_TO_RAD,
  };
}
