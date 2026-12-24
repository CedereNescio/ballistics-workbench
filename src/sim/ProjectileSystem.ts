// Fixed 240 Hz RK2 stepped projectile flight — ZERO Three.js or DOM imports.

import {
  Ammunition,
  BallisticsSettings,
  ImpactTelemetry,
  LaunchConditions,
  RAD_TO_MIL,
  TrajectorySample,
  Vec3,
  computeKineticEnergyJoules,
} from './types.ts';
import {
  PHYSICS_DT,
  stepBallisticRk2,
  vec3Length,
  vec3Lerp,
  vec3Scale,
} from './math.ts';

export interface ActiveProjectile {
  readonly id: number;
  readonly ammunition: Ammunition;
  readonly initialVelocityMs: number;
  readonly muzzleKineticEnergyJ: number;
  position: Vec3;
  velocity: Vec3;
  timeSec: number;
  alive: boolean;
  readonly samples: TrajectorySample[];
}

export interface CompletedTrajectory {
  readonly id: number;
  readonly initialVelocityMs: number;
  readonly samples: readonly TrajectorySample[];
  readonly impact: ImpactTelemetry | null;
}

const MAX_STORED_TRAJECTORIES = 60;
const GROUND_PLANE_Y = -20.0; // Range floor 20 m below elevated LOS plane

export class ProjectileSystem {
  private nextId = 1;
  private accumulatorSec = 0;
  private activeInternal: ActiveProjectile[] = [];
  private trajectoriesInternal: CompletedTrajectory[] = [];
  private impactsInternal: ImpactTelemetry[] = [];

  get activeProjectiles(): readonly ActiveProjectile[] {
    return this.activeInternal;
  }

  get completedTrajectories(): readonly CompletedTrajectory[] {
    return this.trajectoriesInternal;
  }

  get impacts(): readonly ImpactTelemetry[] {
    return this.impactsInternal;
  }

  spawn(launchList: readonly LaunchConditions[]): ActiveProjectile[] {
    const spawned: ActiveProjectile[] = [];
    for (const lc of launchList) {
      const vel = vec3Scale(lc.direction, lc.initialVelocityMs);
      const proj: ActiveProjectile = {
        id: this.nextId++,
        ammunition: lc.ammunition,
        initialVelocityMs: lc.initialVelocityMs,
        muzzleKineticEnergyJ: lc.muzzleKineticEnergyJ,
        position: { ...lc.origin },
        velocity: vel,
        timeSec: 0,
        alive: true,
        samples: [
          {
            position: { ...lc.origin },
            velocityMs: lc.initialVelocityMs,
            kineticEnergyJ: lc.muzzleKineticEnergyJ,
            timeSec: 0,
          },
        ],
      };
      this.activeInternal.push(proj);
      spawned.push(proj);
    }
    return spawned;
  }

  /**
   * Advances simulation by dt using fixed 240 Hz RK2 midpoint substeps.
   * Returns any newly recorded ImpactTelemetry from this update call.
   */
  update(
    dt: number,
    targetDistanceMeters: number,
    settings: BallisticsSettings
  ): ImpactTelemetry[] {
    const newImpacts: ImpactTelemetry[] = [];
    if (dt <= 0) return newImpacts;

    this.accumulatorSec += dt;
    while (this.accumulatorSec >= PHYSICS_DT) {
      this.accumulatorSec -= PHYSICS_DT;
      this.stepFixed(targetDistanceMeters, settings, newImpacts);
    }
    return newImpacts;
  }

  /**
   * Synchronously steps all active projectiles until none remain alive
   * (useful for instant 10-round groups and automated verification).
   */
  flushAll(
    targetDistanceMeters: number,
    settings: BallisticsSettings,
    maxSimSec = 30
  ): ImpactTelemetry[] {
    const newImpacts: ImpactTelemetry[] = [];
    const maxSteps = Math.ceil(maxSimSec / PHYSICS_DT);
    let steps = 0;
    while (this.activeInternal.length > 0 && steps < maxSteps) {
      this.stepFixed(targetDistanceMeters, settings, newImpacts);
      steps++;
    }
    this.accumulatorSec = 0;
    return newImpacts;
  }

  clear(): void {
    this.activeInternal = [];
    this.trajectoriesInternal = [];
    this.impactsInternal = [];
    this.accumulatorSec = 0;
  }

  private stepFixed(
    targetDistanceMeters: number,
    settings: BallisticsSettings,
    outImpacts: ImpactTelemetry[]
  ): void {
    const targetZ = -targetDistanceMeters;
    const remaining: ActiveProjectile[] = [];

    for (const p of this.activeInternal) {
      if (!p.alive) continue;

      const prevPos = p.position;
      const prevVel = p.velocity;
      const prevTime = p.timeSec;

      const next = stepBallisticRk2(
        prevPos,
        prevVel,
        p.ammunition.dragCoefficientK,
        settings,
        PHYSICS_DT
      );
      const nextTime = prevTime + PHYSICS_DT;

      // 1. Check target calibration board plane intersection (z = -targetDistanceMeters)
      let boardHitT: number | null = null;
      if (prevPos.z > targetZ && next.position.z <= targetZ) {
        const denom = next.position.z - prevPos.z;
        boardHitT = denom !== 0 ? (targetZ - prevPos.z) / denom : 0;
      }

      // 2. Check ground plane intersection (y = GROUND_PLANE_Y)
      let groundHitT: number | null = null;
      if (prevPos.y > GROUND_PLANE_Y && next.position.y <= GROUND_PLANE_Y) {
        const denom = next.position.y - prevPos.y;
        groundHitT = denom !== 0 ? (GROUND_PLANE_Y - prevPos.y) / denom : 0;
      }

      // Resolve earliest intersection if any
      if (boardHitT !== null || groundHitT !== null) {
        const isBoard =
          boardHitT !== null && (groundHitT === null || boardHitT <= groundHitT);
        const t = isBoard ? boardHitT! : groundHitT!;
        const hitPoint = vec3Lerp(prevPos, next.position, t);
        const hitVel = vec3Lerp(prevVel, next.velocity, t);
        const hitTime = prevTime + t * PHYSICS_DT;
        const speedMs = vec3Length(hitVel);
        const keJ = computeKineticEnergyJoules(p.ammunition.projectileMassKg, speedMs);
        const distM = Math.max(0.001, -hitPoint.z);

        const impact: ImpactTelemetry = {
          projectileId: p.id,
          calibre: p.ammunition.calibre,
          hitSurface: isBoard ? 'CALIBRATION_BOARD' : 'GROUND',
          distanceMeters: isBoard ? targetDistanceMeters : distM,
          timeOfFlightSec: hitTime,
          offsetFromPoaCm: {
            x: hitPoint.x * 100,
            y: hitPoint.y * 100,
          },
          offsetFromPoaMil: {
            x: Math.atan2(hitPoint.x, isBoard ? targetDistanceMeters : distM) * RAD_TO_MIL,
            y: Math.atan2(hitPoint.y, isBoard ? targetDistanceMeters : distM) * RAD_TO_MIL,
          },
          impactVelocityMs: speedMs,
          impactKineticEnergyJ: keJ,
          impactPoint: hitPoint,
        };

        p.samples.push({
          position: hitPoint,
          velocityMs: speedMs,
          kineticEnergyJ: keJ,
          timeSec: hitTime,
        });
        p.position = hitPoint;
        p.velocity = hitVel;
        p.timeSec = hitTime;
        p.alive = false;

        this.impactsInternal.push(impact);
        outImpacts.push(impact);
        this.archiveTrajectory(p, impact);
        continue;
      }

      p.position = next.position;
      p.velocity = next.velocity;
      p.timeSec = nextTime;

      const speedMs = vec3Length(p.velocity);
      const keJ = computeKineticEnergyJoules(p.ammunition.projectileMassKg, speedMs);

      // Record trajectory sample every ~4 steps (60 Hz) to keep rendering light
      if (Math.round(nextTime / PHYSICS_DT) % 4 === 0) {
        p.samples.push({
          position: { ...p.position },
          velocityMs: speedMs,
          kineticEnergyJ: keJ,
          timeSec: nextTime,
        });
      }

      if (
        -p.position.z > settings.maxRangeMeters ||
        keJ < settings.minEnergyJoules ||
        p.velocity.z >= 0
      ) {
        p.alive = false;
        this.archiveTrajectory(p, null);
        continue;
      }

      remaining.push(p);
    }

    this.activeInternal = remaining;
  }

  private archiveTrajectory(
    p: ActiveProjectile,
    impact: ImpactTelemetry | null
  ): void {
    this.trajectoriesInternal.push({
      id: p.id,
      initialVelocityMs: p.initialVelocityMs,
      samples: p.samples,
      impact,
    });
    if (this.trajectoriesInternal.length > MAX_STORED_TRAJECTORIES) {
      this.trajectoriesInternal.shift();
    }
  }
}
