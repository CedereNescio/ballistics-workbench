// Deterministic range table (DOPE) generator — ZERO Three.js or DOM imports.
// Uses the exact same shared 240 Hz RK2 midpoint step as ZeroSolver & ProjectileSystem.

import {
  BallisticsSettings,
  CLICK_MIL,
  DopeEntry,
  RAD_TO_MIL,
} from './types.ts';
import { BaseWeapon } from './BaseWeapon.ts';
import {
  PHYSICS_DT,
  computeBaselineMuzzleVelocity,
  computeBoreDirectionFromAngles,
  computeKineticEnergyJoules,
  computeMuzzleOrigin,
  stepBallisticRk2,
  vec3Length,
  vec3Lerp,
  vec3Scale,
} from './math.ts';

export const DEFAULT_DOPE_DISTANCES_M: readonly number[] = [
  25, 50, 100, 150, 200, 250, 300, 400, 500, 600, 700, 800, 1000, 1200, 1500, 1800, 2000,
];

/**
 * Generates a deterministic DOPE table for the weapon's current configuration
 * (active sight, current bore angles including clicks, harmonic POI shift, barrel length,
 * muzzle device, subsonic override, and wind settings).
 */
export function calculateDopeTable(
  weapon: BaseWeapon,
  settings: BallisticsSettings,
  distancesMeters: readonly number[] = DEFAULT_DOPE_DISTANCES_M
): DopeEntry[] {
  const sortedDistances = [...distancesMeters].sort((a, b) => a - b);
  if (sortedDistances.length === 0) return [];

  const sight = weapon.activeSight;
  const ammo = weapon.defaultAmmunition;
  const mods = weapon.cachedModifiers;

  const origin = computeMuzzleOrigin(sight.profile);
  const launchAngles = weapon.getCurrentNominalLaunchAngles();
  const direction = computeBoreDirectionFromAngles(launchAngles);
  const muzzleVelocityMs = computeBaselineMuzzleVelocity(
    ammo,
    mods.effectiveBarrelLengthMm,
    mods.velocityDeltaMs,
    settings.subsonicOverrideMs
  );

  const entries: DopeEntry[] = [];
  let pos = { ...origin };
  let vel = vec3Scale(direction, muzzleVelocityMs);
  let timeSec = 0;
  let distIdx = 0;

  const maxDist = sortedDistances[sortedDistances.length - 1];
  const maxSteps = Math.ceil(40 / PHYSICS_DT);

  for (let step = 0; step < maxSteps && distIdx < sortedDistances.length; step++) {
    const next = stepBallisticRk2(pos, vel, ammo.dragCoefficientK, settings, PHYSICS_DT);
    const nextTime = timeSec + PHYSICS_DT;

    while (distIdx < sortedDistances.length) {
      const targetDist = sortedDistances[distIdx];
      const targetZ = -targetDist;
      if (pos.z > targetZ && next.position.z <= targetZ) {
        const denom = next.position.z - pos.z;
        const t = denom !== 0 ? (targetZ - pos.z) / denom : 0;
        const hitPos = vec3Lerp(pos, next.position, t);
        const hitVel = vec3Lerp(vel, next.velocity, t);
        const hitTime = timeSec + t * PHYSICS_DT;
        const speedMs = vec3Length(hitVel);
        const keJ = computeKineticEnergyJoules(ammo.projectileMassKg, speedMs);

        const dropCm = hitPos.y * 100;
        const windDriftCm = hitPos.x * 100;
        const dropMil = Math.atan2(hitPos.y, targetDist) * RAD_TO_MIL;
        const windDriftMil = Math.atan2(hitPos.x, targetDist) * RAD_TO_MIL;

        // Positive requiredElevationClicks means dial UP to compensate for negative drop
        const requiredElevationClicks = Math.round(-dropMil / CLICK_MIL);
        // Positive requiredWindageClicks means dial RIGHT to compensate for negative (left) drift
        const requiredWindageClicks = Math.round(-windDriftMil / CLICK_MIL);

        entries.push({
          distanceMeters: targetDist,
          timeOfFlightSec: hitTime,
          dropCm,
          dropMil,
          windDriftCm,
          windDriftMil,
          requiredElevationClicks,
          requiredWindageClicks,
          remainingVelocityMs: speedMs,
          remainingKineticEnergyJ: keJ,
        });
        distIdx += 1;
      } else {
        break;
      }
    }

    pos = next.position;
    vel = next.velocity;
    timeSec = nextTime;

    const speedMs = vec3Length(vel);
    const keJ = computeKineticEnergyJoules(ammo.projectileMassKg, speedMs);
    if (-pos.z > Math.max(settings.maxRangeMeters, maxDist + 50) || keJ < settings.minEnergyJoules || vel.z >= 0) {
      break;
    }
  }

  return entries;
}
