// Deterministic milestone timer (mocks AnimationPlayer) — ZERO Three.js or DOM imports.

import {
  ManipulationOperation,
  ManipulationProgress,
  MechanicalMilestone,
} from './types.ts';
import { clamp } from './math.ts';

export interface ScheduledMilestone {
  readonly atNormalizedTime: number; // [0, 1]
  readonly milestone: MechanicalMilestone;
}

export class ManipulationRunner {
  private operation: ManipulationOperation = 'NONE';
  private durationSec = 0;
  private elapsedSec = 0;
  private milestones: ScheduledMilestone[] = [];
  private nextMilestoneIdx = 0;
  private runToken = 0;

  get isRunning(): boolean {
    return this.operation !== 'NONE';
  }

  get currentOperation(): ManipulationOperation {
    return this.operation;
  }

  getProgress(): ManipulationProgress {
    const phaseProgress =
      this.operation === 'NONE' || this.durationSec <= 0
        ? 0
        : clamp(this.elapsedSec / this.durationSec, 0, 1);
    return {
      operation: this.operation,
      phaseProgress,
    };
  }

  start(
    operation: ManipulationOperation,
    durationSec: number,
    milestones: ScheduledMilestone[]
  ): void {
    this.runToken += 1;
    this.operation = operation;
    this.durationSec = Math.max(1e-4, durationSec);
    this.elapsedSec = 0;
    this.milestones = [...milestones].sort(
      (a, b) => a.atNormalizedTime - b.atNormalizedTime
    );
    this.nextMilestoneIdx = 0;
  }

  cancel(): void {
    this.runToken += 1;
    this.operation = 'NONE';
    this.durationSec = 0;
    this.elapsedSec = 0;
    this.milestones = [];
    this.nextMilestoneIdx = 0;
  }

  update(
    dt: number,
    onMilestone: (milestone: MechanicalMilestone) => void
  ): void {
    if (this.operation === 'NONE' || dt <= 0) return;

    const tokenAtStart = this.runToken;
    this.elapsedSec += dt;
    const progress = clamp(this.elapsedSec / this.durationSec, 0, 1);

    while (
      this.nextMilestoneIdx < this.milestones.length &&
      this.milestones[this.nextMilestoneIdx].atNormalizedTime <= progress + 1e-9
    ) {
      const ms = this.milestones[this.nextMilestoneIdx].milestone;
      this.nextMilestoneIdx += 1;
      onMilestone(ms);
      // If milestone handler canceled or started a new operation, stop advancing old run
      if (this.runToken !== tokenAtStart) {
        return;
      }
    }

    if (progress >= 1 - 1e-9 && this.runToken === tokenAtStart) {
      this.operation = 'NONE';
      this.elapsedSec = 0;
      this.durationSec = 0;
      this.milestones = [];
      this.nextMilestoneIdx = 0;
    }
  }
}
