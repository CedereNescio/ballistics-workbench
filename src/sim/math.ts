// Pure simulation math — ZERO Three.js or DOM imports.
// Right-handed SI metric: +X = Right, +Y = Up, -Z = Forward (Downrange).

import {
  Ammunition,
  BallisticsSettings,
  BoreConvergenceAngles,
  GroupStats,
  ImpactTelemetry,
  OpticProfile,
  RAD_TO_MIL,
  RAD_TO_MOA,
  Vec2,
  Vec3,
  computeKineticEnergyJoules,
} from './types.ts';

export const PHYSICS_HZ = 240;
export const PHYSICS_DT = 1 / PHYSICS_HZ;

// --- Vec3 Helpers ---

export function vec3(x: number, y: number, z: number): Vec3 {
  return { x, y, z };
}

export function vec3Add(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function vec3Sub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function vec3Scale(v: Vec3, s: number): Vec3 {
  return { x: v.x * s, y: v.y * s, z: v.z * s };
}

export function vec3Length(v: Vec3): number {
  return Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
}

export function vec3Normalize(v: Vec3): Vec3 {
  const len = vec3Length(v);
  if (len === 0) return { x: 0, y: 0, z: -1 };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

export function vec3Lerp(a: Vec3, b: Vec3, t: number): Vec3 {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
  };
}

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

// --- Coordinate & Bore Geometry ---

/**
 * Muzzle position relative to the active sight LOS origin (0, 0, 0).
 * +X = Right, +Y = Up, -Z = Downrange.
 */
export function computeMuzzleOrigin(optic: OpticProfile): Vec3 {
  return {
    x: -optic.lateralOffsetMeters,
    y: -optic.heightOverBoreMeters,
    z: -optic.muzzleForwardOffsetMeters,
  };
}

/**
 * Unit bore direction vector from pitch (theta, + up) and yaw (psi, + right).
 * d(theta, psi) = (sin(psi)*cos(theta), sin(theta), -cos(psi)*cos(theta))
 */
export function computeBoreDirection(pitchRad: number, yawRad: number): Vec3 {
  const cosTheta = Math.cos(pitchRad);
  return {
    x: Math.sin(yawRad) * cosTheta,
    y: Math.sin(pitchRad),
    z: -Math.cos(yawRad) * cosTheta,
  };
}

export function computeBoreDirectionFromAngles(angles: BoreConvergenceAngles): Vec3 {
  return computeBoreDirection(angles.pitchRad, angles.yawRad);
}

/**
 * Compute baseline muzzle velocity (m/s) before random velocity SD.
 */
export function computeBaselineMuzzleVelocity(
  ammo: Ammunition,
  effectiveBarrelLengthMm: number,
  velocityDeltaMs: number,
  subsonicOverrideMs: number | null
): number {
  const base =
    subsonicOverrideMs !== null
      ? subsonicOverrideMs
      : ammo.referenceVelocityMs +
        (effectiveBarrelLengthMm - ammo.referenceBarrelLengthMm) *
          ammo.velocityPerMmDelta;
  return Math.max(1, base + velocityDeltaMs);
}

// --- Seeded PRNG (Mulberry32) & 2D Gaussian ---

export class SeededPrng {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  reset(seed: number): void {
    this.state = seed >>> 0;
  }

  /** Returns uniform float in [0, 1). */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Returns standard normal N(0, 1) pair via Box-Muller transform. */
  nextGaussian2D(): Vec2 {
    let u1 = this.next();
    while (u1 <= 1e-12) u1 = this.next();
    const u2 = this.next();
    const r = Math.sqrt(-2.0 * Math.log(u1));
    const theta = 2.0 * Math.PI * u2;
    return {
      x: r * Math.cos(theta),
      y: r * Math.sin(theta),
    };
  }

  /** Returns single standard normal N(0, 1). */
  nextGaussian(): number {
    return this.nextGaussian2D().x;
  }

  /** Returns uniform float in [min, max). */
  nextRange(min: number, max: number): number {
    return min + this.next() * (max - min);
  }
}

// --- Shared 240 Hz RK2 Midpoint Physics Step ---

export interface Rk2StepResult {
  position: Vec3;
  velocity: Vec3;
}

function computeAcceleration(
  velocity: Vec3,
  dragCoefficientK: number,
  gravityMs2: number,
  windVectorMs: Vec3
): Vec3 {
  const vRelX = velocity.x - windVectorMs.x;
  const vRelY = velocity.y - windVectorMs.y;
  const vRelZ = velocity.z - windVectorMs.z;
  const speedRel = Math.sqrt(vRelX * vRelX + vRelY * vRelY + vRelZ * vRelZ);
  const dragFactor = dragCoefficientK * speedRel;
  return {
    x: -dragFactor * vRelX,
    y: gravityMs2 - dragFactor * vRelY,
    z: -dragFactor * vRelZ,
  };
}

/**
 * Single shared 240 Hz RK2 midpoint step used identically by
 * ZeroSolver.ts, ProjectileSystem.ts, and DopeCalculator.ts.
 */
export function stepBallisticRk2(
  position: Vec3,
  velocity: Vec3,
  dragCoefficientK: number,
  settings: Pick<BallisticsSettings, 'simplifiedNoWind' | 'windVectorMs' | 'gravityMs2'>,
  dt: number = PHYSICS_DT
): Rk2StepResult {
  const wind: Vec3 = settings.simplifiedNoWind
    ? { x: 0, y: 0, z: 0 }
    : settings.windVectorMs;

  const a1 = computeAcceleration(velocity, dragCoefficientK, settings.gravityMs2, wind);
  const vMid: Vec3 = {
    x: velocity.x + a1.x * (0.5 * dt),
    y: velocity.y + a1.y * (0.5 * dt),
    z: velocity.z + a1.z * (0.5 * dt),
  };
  const aMid = computeAcceleration(vMid, dragCoefficientK, settings.gravityMs2, wind);

  return {
    position: {
      x: position.x + vMid.x * dt,
      y: position.y + vMid.y * dt,
      z: position.z + vMid.z * dt,
    },
    velocity: {
      x: velocity.x + aMid.x * dt,
      y: velocity.y + aMid.y * dt,
      z: velocity.z + aMid.z * dt,
    },
  };
}

export interface PlaneCrossingResult {
  hitPoint: Vec3;
  hitVelocity: Vec3;
  timeOfFlightSec: number;
  speedMs: number;
  kineticEnergyJ: number;
}

/**
 * Simulates a single deterministic flight using stepBallisticRk2 until crossing z = -distanceMeters.
 * Returns null if the projectile terminates (maxRange, minEnergy, or stalled) before crossing.
 */
export function simulateToDistancePlane(
  origin: Vec3,
  direction: Vec3,
  initialVelocityMs: number,
  ammo: Ammunition,
  distanceMeters: number,
  settings: Pick<
    BallisticsSettings,
    'simplifiedNoWind' | 'windVectorMs' | 'gravityMs2' | 'maxRangeMeters' | 'minEnergyJoules'
  >
): PlaneCrossingResult | null {
  const targetZ = -distanceMeters;
  let pos: Vec3 = { ...origin };
  let vel: Vec3 = vec3Scale(direction, initialVelocityMs);
  let timeSec = 0;

  // Already past plane?
  if (pos.z <= targetZ) {
    const speed = vec3Length(vel);
    return {
      hitPoint: pos,
      hitVelocity: vel,
      timeOfFlightSec: 0,
      speedMs: speed,
      kineticEnergyJ: computeKineticEnergyJoules(ammo.projectileMassKg, speed),
    };
  }

  const maxSteps = Math.ceil(60 * PHYSICS_HZ); // 60s hard safety cap
  for (let step = 0; step < maxSteps; step++) {
    const next = stepBallisticRk2(pos, vel, ammo.dragCoefficientK, settings, PHYSICS_DT);
    const nextTime = timeSec + PHYSICS_DT;

    // Check crossing of target plane z = -distanceMeters
    if (pos.z > targetZ && next.position.z <= targetZ) {
      const denom = next.position.z - pos.z;
      const t = denom !== 0 ? (targetZ - pos.z) / denom : 0;
      const hitPoint = vec3Lerp(pos, next.position, t);
      const hitVelocity = vec3Lerp(vel, next.velocity, t);
      const speedMs = vec3Length(hitVelocity);
      return {
        hitPoint,
        hitVelocity,
        timeOfFlightSec: timeSec + t * PHYSICS_DT,
        speedMs,
        kineticEnergyJ: computeKineticEnergyJoules(ammo.projectileMassKg, speedMs),
      };
    }

    pos = next.position;
    vel = next.velocity;
    timeSec = nextTime;

    const speed = vec3Length(vel);
    const ke = computeKineticEnergyJoules(ammo.projectileMassKg, speed);
    if (-pos.z > settings.maxRangeMeters || ke < settings.minEnergyJoules || vel.z >= 0) {
      return null;
    }
  }

  return null;
}

// --- Group Dispersion Statistics ---

export function computeGroupStats(
  impacts: readonly ImpactTelemetry[],
  distanceMeters: number
): GroupStats | null {
  if (impacts.length === 0) return null;

  let sumX = 0;
  let sumY = 0;
  for (const imp of impacts) {
    sumX += imp.offsetFromPoaCm.x;
    sumY += imp.offsetFromPoaCm.y;
  }
  const meanX = sumX / impacts.length;
  const meanY = sumY / impacts.length;

  let sumRadius = 0;
  for (const imp of impacts) {
    const dx = imp.offsetFromPoaCm.x - meanX;
    const dy = imp.offsetFromPoaCm.y - meanY;
    sumRadius += Math.sqrt(dx * dx + dy * dy);
  }
  const meanRadiusCm = sumRadius / impacts.length;

  let maxDistCm = 0;
  for (let i = 0; i < impacts.length; i++) {
    for (let j = i + 1; j < impacts.length; j++) {
      const dx = impacts[i].offsetFromPoaCm.x - impacts[j].offsetFromPoaCm.x;
      const dy = impacts[i].offsetFromPoaCm.y - impacts[j].offsetFromPoaCm.y;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d > maxDistCm) maxDistCm = d;
    }
  }

  const maxDistM = maxDistCm / 100;
  const esRad = distanceMeters > 0 ? Math.atan2(maxDistM, distanceMeters) : 0;

  return {
    shotCount: impacts.length,
    distanceMeters,
    extremeSpreadMil: esRad * RAD_TO_MIL,
    extremeSpreadMoa: esRad * RAD_TO_MOA,
    meanRadiusCm,
    meanPointOfImpactCm: { x: meanX, y: meanY },
  };
}

export { computeKineticEnergyJoules };
