// Pure simulation magazine entity — ZERO Three.js or DOM imports.

import {
  Ammunition,
  MagazineProfile,
  MagazineRuntimeState,
  MagazineState,
} from './types.ts';

let nextMagazineSeq = 1;

export class BaseMagazine {
  readonly runtime: MagazineRuntimeState;

  constructor(
    profile: MagazineProfile,
    ammunition: Ammunition,
    initialRounds: number = profile.capacity,
    initialState: MagazineState = 'STORED',
    instanceId?: string
  ) {
    const clamped = Math.max(0, Math.min(profile.capacity, initialRounds));
    this.runtime = {
      instanceId: instanceId ?? `mag-${profile.id}-${nextMagazineSeq++}`,
      profile,
      ammunition,
      currentRounds: clamped,
      state: initialState,
    };
  }

  get currentRounds(): number {
    return this.runtime.currentRounds;
  }

  get capacity(): number {
    return this.runtime.profile.capacity;
  }

  get isEmpty(): boolean {
    return this.runtime.currentRounds <= 0;
  }

  get isFull(): boolean {
    return this.runtime.currentRounds >= this.runtime.profile.capacity;
  }

  get state(): MagazineState {
    return this.runtime.state;
  }

  setState(nextState: MagazineState): void {
    this.runtime.state = nextState;
  }

  consumeRound(): Ammunition | null {
    if (this.runtime.currentRounds <= 0) {
      return null;
    }
    this.runtime.currentRounds -= 1;
    return this.runtime.ammunition;
  }

  loadRound(): boolean {
    if (this.runtime.currentRounds >= this.runtime.profile.capacity) {
      return false;
    }
    this.runtime.currentRounds += 1;
    return true;
  }

  refill(): void {
    this.runtime.currentRounds = this.runtime.profile.capacity;
  }

  computeTotalMassKg(): number {
    return (
      this.runtime.profile.emptyWeightKg +
      this.runtime.currentRounds * this.runtime.ammunition.projectileMassKg
    );
  }
}
