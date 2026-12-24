// Universal mechanism-based BaseWeapon coordinator — ZERO Three.js or DOM imports.
// Zero firearm-category branching: all behavior driven strictly by
// ActionCycleType, FeedMechanismType, FireControlCapability, WeaponState, and WeaponProfile.

import {
  Ammunition,
  AttachmentModifier,
  BallisticsSettings,
  BoreConvergenceAngles,
  CachedWeaponModifiers,
  ChamberSlot,
  CLICK_MIL,
  CLICK_RAD,
  FireEventResult,
  FireMode,
  GenericInputIntent,
  LaunchConditions,
  MagazineProfile,
  ManipulationProgress,
  MechanicalMilestone,
  MIL_TO_RAD,
  OpticProfile,
  RecoilOutput,
  SightSocketInstance,
  WeaponEventLogEntry,
  WeaponProfile,
  WeaponSimulationSettings,
  WeaponState,
  computeKineticEnergyJoules,
} from './types.ts';
import {
  SeededPrng,
  clamp,
  computeBaselineMuzzleVelocity,
  computeBoreDirection,
  computeMuzzleOrigin,
} from './math.ts';
import { BaseMagazine } from './BaseMagazine.ts';
import { ManipulationRunner } from './ManipulationRunner.ts';
import { MUZZLE_NONE, WeaponPresetBundle } from './presets.ts';
import { solveBoreConvergenceAngles } from './ZeroSolver.ts';

const MAX_EVENT_LOG = 120;

export class BaseWeapon {
  readonly profile: WeaponProfile;
  readonly defaultAmmunition: Ammunition;
  readonly magazineProfile: MagazineProfile | null;

  readonly state: WeaponState;
  readonly simSettings: WeaponSimulationSettings;
  readonly sights: SightSocketInstance[];

  private muzzleAttachment: AttachmentModifier = MUZZLE_NONE;
  private barrelLengthOverrideMm: number;
  private cachedModifiersInternal!: CachedWeaponModifiers;
  private modifierCacheRevisionInternal = 0;

  private readonly runner = new ManipulationRunner();
  private readonly prng: SeededPrng;
  private simClockSec = 0;
  private eventLogInternal: WeaponEventLogEntry[] = [];
  private activeMagazineEntity: BaseMagazine | null = null;
  private lastFireResultInternal: FireEventResult | null = null;

  constructor(
    preset: WeaponPresetBundle,
    ballisticsSettings: BallisticsSettings,
    simSettings?: Partial<WeaponSimulationSettings>
  ) {
    this.profile = preset.profile;
    this.defaultAmmunition = preset.ammunition;
    this.magazineProfile = preset.magazineProfile;
    this.barrelLengthOverrideMm = preset.profile.barrelLengthMm;
    this.prng = new SeededPrng(ballisticsSettings.dispersionSeed);

    this.simSettings = {
      manualWeaponManipulation: simSettings?.manualWeaponManipulation ?? false,
    };

    // Initialize chambers (Chamber Invariant: chambered === false iff chamberedAmmunition === null)
    const chambers: ChamberSlot[] = [];
    for (let i = 0; i < this.profile.chamberCount; i++) {
      chambers.push({
        chambered: true,
        chamberedAmmunition: this.defaultAmmunition,
      });
    }

    // Initialize feed source strictly by FeedMechanismType
    let insertedMag: BaseMagazine | null = null;
    let loadedShells = 0;
    let internalAmmo: Ammunition | null = null;

    if (this.profile.feedMechanism === 'DETACHABLE_MAG' && this.magazineProfile) {
      // Full magazine inserted + 1 in chamber
      insertedMag = new BaseMagazine(
        this.magazineProfile,
        this.defaultAmmunition,
        this.magazineProfile.capacity,
        'INSERTED'
      );
      this.activeMagazineEntity = insertedMag;
    } else if (this.profile.feedMechanism === 'INTERNAL_MAG') {
      // 1 chambered + remaining capacity in internal magazine
      loadedShells = Math.max(0, this.profile.internalCapacity - 1);
      internalAmmo = this.defaultAmmunition;
    }

    const defaultFireMode: FireMode =
      this.profile.fireControl === 'FULL_AUTO' ? 'FULL_AUTO' : 'SEMI';

    this.state = {
      equipped: true,
      actionState: 'FORWARD',
      selectedFireMode: defaultFireMode,
      triggerHeld: false,
      triggerConsumedForSemi: false,
      chambers,
      activeChamberIndex: 0,
      insertedMagazine: insertedMag ? insertedMag.runtime : null,
      loadedShells,
      internalAmmunition: internalAmmo,
      breakOpenState: false,
      activeOperation: 'NONE',
      pendingResumeAfterEquip: false,
      lockedOpen: false,
      activeSightIndex: 0,
    };

    // Initialize sight sockets & solve initial Arsenal zeroes
    this.sights = preset.optics.map((optic, idx) =>
      this.createSightSocket(optic, `sight-${idx}`)
    );

    // Compute initial cached modifiers before solving zeros
    this.recomputeModifierCache();

    // Solve Arsenal base zeroes for all mounted optics
    for (const sight of this.sights) {
      this.solveSightZero(sight, ballisticsSettings);
    }

    this.log('BASE_WEAPON', `Initialized ${this.profile.displayName} (${this.defaultAmmunition.calibre})`);
  }

  private createSightSocket(optic: OpticProfile, socketId: string): SightSocketInstance {
    return {
      socketId,
      profile: optic,
      currentZoom: optic.minZoom,
      zeroedDistanceMeters: optic.baseZeroDistanceMeters,
      zeroedBaseAngles: { pitchRad: 0, yawRad: 0 },
      steppedIndex: 0,
      elevationClicks: 0,
      windageClicks: 0,
    };
  }

  private solveSightZero(
    sight: SightSocketInstance,
    ballisticsSettings: BallisticsSettings,
    compensateHarmonic = false
  ): void {
    const mv = computeBaselineMuzzleVelocity(
      this.defaultAmmunition,
      this.cachedModifiersInternal.effectiveBarrelLengthMm,
      this.cachedModifiersInternal.velocityDeltaMs,
      ballisticsSettings.subsonicOverrideMs
    );
    sight.zeroedBaseAngles = solveBoreConvergenceAngles({
      optic: sight.profile,
      ammunition: this.defaultAmmunition,
      muzzleVelocityMs: mv,
      zeroDistanceMeters: sight.zeroedDistanceMeters,
      gravityMs2: ballisticsSettings.gravityMs2,
      harmonicPoiShiftMil: compensateHarmonic
        ? this.cachedModifiersInternal.harmonicPoiShiftMil
        : { x: 0, y: 0 },
    });
  }

  // --- Read-Only Accessors ---

  get cachedModifiers(): CachedWeaponModifiers {
    return this.cachedModifiersInternal;
  }

  get modifierCacheRevision(): number {
    return this.modifierCacheRevisionInternal;
  }

  get activeSight(): SightSocketInstance {
    return this.sights[this.state.activeSightIndex];
  }

  get currentMuzzleDevice(): AttachmentModifier {
    return this.muzzleAttachment;
  }

  get barrelLengthMm(): number {
    return this.barrelLengthOverrideMm;
  }

  get eventLog(): readonly WeaponEventLogEntry[] {
    return this.eventLogInternal;
  }

  get lastFireResult(): FireEventResult | null {
    return this.lastFireResultInternal;
  }

  getManipulationProgress(): ManipulationProgress {
    return this.runner.getProgress();
  }

  getActiveChamber(): ChamberSlot {
    return this.state.chambers[this.state.activeChamberIndex];
  }

  getChamberedCount(): number {
    let count = 0;
    for (const c of this.state.chambers) {
      if (c.chambered) count++;
    }
    return count;
  }

  getReserveInWeaponCount(): number {
    if (this.profile.feedMechanism === 'DETACHABLE_MAG') {
      return this.state.insertedMagazine ? this.state.insertedMagazine.currentRounds : 0;
    }
    if (this.profile.feedMechanism === 'INTERNAL_MAG') {
      return this.state.loadedShells;
    }
    return 0;
  }

  resetSeed(seed: number): void {
    this.prng.reset(seed);
  }

  // --- Modifier Caching (Mandatory: NEVER called inside fire()) ---

  private recomputeModifierCache(): void {
    this.modifierCacheRevisionInternal += 1;
    const sightMass = this.sights.reduce((acc, s) => acc + s.profile.massKg, 0);
    const magMass = this.activeMagazineEntity
      ? this.activeMagazineEntity.computeTotalMassKg()
      : 0;

    this.cachedModifiersInternal = {
      revision: this.modifierCacheRevisionInternal,
      totalMassKg:
        this.profile.baseMassKg +
        sightMass +
        magMass +
        this.muzzleAttachment.massKg,
      effectiveBarrelLengthMm:
        this.barrelLengthOverrideMm +
        this.muzzleAttachment.effectiveBarrelLengthDeltaMm,
      velocityDeltaMs: this.muzzleAttachment.velocityDeltaMs,
      dispersionMultiplier: this.muzzleAttachment.dispersionMultiplier,
      harmonicPoiShiftMil: {
        x: this.muzzleAttachment.harmonicPoiShiftMil.x,
        y: this.muzzleAttachment.harmonicPoiShiftMil.y,
      },
      muzzleClimbMultiplier: this.muzzleAttachment.muzzleClimbMultiplier,
      horizontalRecoilMultiplier:
        this.muzzleAttachment.horizontalRecoilMultiplier,
      cameraShakeMultiplier: this.muzzleAttachment.cameraShakeMultiplier,
      soundSignatureMultiplier: this.muzzleAttachment.soundSignatureMultiplier,
    };
  }

  /**
   * Attaches a muzzle device. Updates cachedModifiers & increments modifierCacheRevision
   * WITHOUT silently re-zeroing any mounted optics (natural POI shift).
   */
  setMuzzleAttachment(attachment: AttachmentModifier): void {
    if (this.muzzleAttachment.id === attachment.id) return;
    this.muzzleAttachment = attachment;
    this.recomputeModifierCache();
    this.log(
      'BASE_WEAPON',
      `Muzzle device -> ${attachment.label} (rev ${this.modifierCacheRevisionInternal}, Δv ${attachment.velocityDeltaMs >= 0 ? '+' : ''}${attachment.velocityDeltaMs} m/s, POI ${attachment.harmonicPoiShiftMil.x.toFixed(2)}/${attachment.harmonicPoiShiftMil.y.toFixed(2)} MIL)`
    );
  }

  /**
   * Overrides barrel length in mm. Updates cachedModifiers & increments modifierCacheRevision
   * WITHOUT silently re-zeroing.
   */
  setBarrelLengthOverrideMm(lengthMm: number): void {
    if (Math.abs(this.barrelLengthOverrideMm - lengthMm) < 1e-6) return;
    this.barrelLengthOverrideMm = lengthMm;
    this.recomputeModifierCache();
    this.log(
      'BASE_WEAPON',
      `Barrel length -> ${lengthMm.toFixed(0)} mm (rev ${this.modifierCacheRevisionInternal})`
    );
  }

  // --- Optics, Turrets & Explicit Arsenal Zeroing ---

  setActiveSightIndex(index: number): void {
    if (index < 0 || index >= this.sights.length || index === this.state.activeSightIndex) {
      return;
    }
    this.state.activeSightIndex = index;
    this.recomputeModifierCache();
    this.log('OPTIC', `Active sight -> ${this.activeSight.profile.displayName}`);
  }

  setZoom(zoom: number): void {
    const sight = this.activeSight;
    sight.currentZoom = clamp(zoom, sight.profile.minZoom, sight.profile.maxZoom);
  }

  dialElevationClicks(deltaClicks: number): void {
    const sight = this.activeSight;
    if (sight.profile.zeroingMode !== 'ANGULAR_MIL') return;
    const minClicks = Math.round(sight.profile.elevationTravelMil.min / CLICK_MIL);
    const maxClicks = Math.round(sight.profile.elevationTravelMil.max / CLICK_MIL);
    sight.elevationClicks = clamp(sight.elevationClicks + deltaClicks, minClicks, maxClicks);
    this.log(
      'OPTIC',
      `Elevation turret: ${(sight.elevationClicks * CLICK_MIL).toFixed(1)} MIL (${sight.elevationClicks} clicks)`
    );
  }

  dialWindageClicks(deltaClicks: number): void {
    const sight = this.activeSight;
    if (sight.profile.zeroingMode !== 'ANGULAR_MIL') return;
    const minClicks = Math.round(sight.profile.windageTravelMil.min / CLICK_MIL);
    const maxClicks = Math.round(sight.profile.windageTravelMil.max / CLICK_MIL);
    sight.windageClicks = clamp(sight.windageClicks + deltaClicks, minClicks, maxClicks);
    this.log(
      'OPTIC',
      `Windage turret: ${(sight.windageClicks * CLICK_MIL).toFixed(1)} MIL (${sight.windageClicks} clicks)`
    );
  }

  returnToZero(): void {
    const sight = this.activeSight;
    if (sight.profile.zeroingMode === 'ANGULAR_MIL') {
      sight.elevationClicks = 0;
      sight.windageClicks = 0;
      this.log('OPTIC', `${sight.profile.displayName} returned to 0.0 / 0.0 MIL`);
    }
  }

  setSteppedDistance(
    stepIndex: number,
    ballisticsSettings: BallisticsSettings
  ): void {
    const sight = this.activeSight;
    if (sight.profile.zeroingMode !== 'STEPPED_METERS') return;
    const clampedIdx = clamp(stepIndex, 0, sight.profile.steppedDistancesMeters.length - 1);
    sight.steppedIndex = clampedIdx;
    sight.zeroedDistanceMeters = sight.profile.steppedDistancesMeters[clampedIdx];
    this.solveSightZero(sight, ballisticsSettings, false);
    this.log('OPTIC', `${sight.profile.displayName} stepped zero -> ${sight.zeroedDistanceMeters} m`);
  }

  /**
   * Explicit "Zero Optic to Current Loadout (Arsenal)" action:
   * Re-solves zeroedBaseAngles with current muzzle velocity and harmonic POI shift,
   * resetting clicks to 0 / 0.
   */
  zeroActiveOpticToCurrentLoadout(ballisticsSettings: BallisticsSettings): void {
    const sight = this.activeSight;
    this.solveSightZero(sight, ballisticsSettings, true);
    sight.elevationClicks = 0;
    sight.windageClicks = 0;
    this.log(
      'OPTIC',
      `Arsenal zeroed ${sight.profile.displayName} @ ${sight.zeroedDistanceMeters} m (clicks 0/0, loadout compensated)`
    );
  }

  /**
   * Current physical bore angles (base zero + turret clicks, before harmonic/dispersion).
   */
  getCurrentBoreAngles(): BoreConvergenceAngles {
    const sight = this.activeSight;
    if (sight.profile.zeroingMode === 'ANGULAR_MIL') {
      return {
        pitchRad: sight.zeroedBaseAngles.pitchRad + sight.elevationClicks * CLICK_RAD,
        yawRad: sight.zeroedBaseAngles.yawRad + sight.windageClicks * CLICK_RAD,
      };
    }
    return {
      pitchRad: sight.zeroedBaseAngles.pitchRad,
      yawRad: sight.zeroedBaseAngles.yawRad,
    };
  }

  /**
   * Current physical launch angles including harmonic POI shift (excluding per-shot dispersion).
   */
  getCurrentNominalLaunchAngles(): BoreConvergenceAngles {
    const bore = this.getCurrentBoreAngles();
    const harm = this.cachedModifiersInternal.harmonicPoiShiftMil;
    return {
      pitchRad: bore.pitchRad + harm.y * MIL_TO_RAD,
      yawRad: bore.yawRad + harm.x * MIL_TO_RAD,
    };
  }

  // --- Generic Input Intent Handling ---

  handleIntent(
    intent: GenericInputIntent,
    ballisticsSettings: BallisticsSettings
  ): FireEventResult | null {
    switch (intent) {
      case 'PRIMARY_PRESSED': {
        this.state.triggerHeld = true;
        this.state.triggerConsumedForSemi = false;
        this.log('INPUT', 'PRIMARY_PRESSED (trigger pulled)');
        return this.tryFire(ballisticsSettings);
      }

      case 'PRIMARY_RELEASED': {
        this.state.triggerHeld = false;
        this.state.triggerConsumedForSemi = false;
        return null;
      }

      case 'MANIPULATE': {
        this.log('INPUT', 'MANIPULATE');
        this.startManualCycle();
        return null;
      }

      case 'RELOAD': {
        this.log('INPUT', 'RELOAD');
        this.startReload();
        return null;
      }

      case 'TOGGLE_FIRE_MODE': {
        if (this.profile.fireControl === 'SELECT_FIRE') {
          this.state.selectedFireMode =
            this.state.selectedFireMode === 'SEMI' ? 'FULL_AUTO' : 'SEMI';
          this.log('BASE_WEAPON', `Fire mode -> ${this.state.selectedFireMode}`);
        } else {
          this.log('BASE_WEAPON', `Fire mode fixed (${this.state.selectedFireMode})`);
        }
        return null;
      }

      case 'SWITCH_SIGHT': {
        if (this.sights.length > 1) {
          const nextIdx = (this.state.activeSightIndex + 1) % this.sights.length;
          this.setActiveSightIndex(nextIdx);
        }
        return null;
      }

      case 'INTERRUPT_HOLSTER': {
        this.interruptAndHolster();
        return null;
      }

      case 'EQUIP': {
        this.equipWeapon();
        return null;
      }
    }
  }

  /**
   * Advances manipulation runner and handles continuous FULL_AUTO firing on cycle readiness.
   */
  update(dt: number, ballisticsSettings: BallisticsSettings): FireEventResult[] {
    const firedEvents: FireEventResult[] = [];
    if (dt <= 0) return firedEvents;

    this.simClockSec += dt;

    if (this.runner.isRunning) {
      this.runner.update(dt, (milestone) => this.onMechanicalMilestone(milestone));
    }

    // FULL_AUTO continuous firing without re-triggering PRIMARY_PRESSED
    if (
      this.state.equipped &&
      this.state.triggerHeld &&
      this.state.selectedFireMode === 'FULL_AUTO' &&
      this.state.actionState === 'FORWARD' &&
      this.state.activeOperation === 'NONE' &&
      !this.state.breakOpenState
    ) {
      const result = this.tryFire(ballisticsSettings);
      if (result) {
        firedEvents.push(result);
      }
    }

    return firedEvents;
  }

  // --- Firing Logic (NEVER recomputes cachedModifiers) ---

  private canFireNow(): boolean {
    if (!this.state.equipped) return false;
    if (this.state.actionState !== 'FORWARD') return false;
    if (this.state.activeOperation !== 'NONE') return false;
    if (this.state.breakOpenState) return false;
    if (this.state.selectedFireMode === 'SEMI' && this.state.triggerConsumedForSemi) {
      return false;
    }
    return true;
  }

  private findFireableChamberIndex(): number {
    if (this.state.chambers[this.state.activeChamberIndex]?.chambered) {
      return this.state.activeChamberIndex;
    }
    for (let i = 0; i < this.state.chambers.length; i++) {
      if (this.state.chambers[i].chambered) return i;
    }
    return -1;
  }

  private tryFire(ballisticsSettings: BallisticsSettings): FireEventResult | null {
    if (!this.canFireNow()) return null;

    const chamberIdx = this.findFireableChamberIndex();
    if (chamberIdx === -1) {
      this.state.triggerConsumedForSemi = true;
      this.log('BASE_WEAPON', 'Dry fire (chamber empty)');
      return null;
    }

    const chamber = this.state.chambers[chamberIdx];
    const ammo = chamber.chamberedAmmunition;
    if (!ammo) return null;

    // Enforce chamber invariant: clear chamber immediately on fire
    chamber.chambered = false;
    chamber.chamberedAmmunition = null;
    this.state.activeChamberIndex = (chamberIdx + 1) % this.profile.chamberCount;

    if (this.state.selectedFireMode === 'SEMI') {
      this.state.triggerConsumedForSemi = true;
    }

    // Read cached modifiers ONLY (never recompute in fire())
    const mods = this.cachedModifiersInternal;
    const sight = this.activeSight;
    const origin = computeMuzzleOrigin(sight.profile);
    const boreAngles = this.getCurrentBoreAngles();
    const baseVelocity = computeBaselineMuzzleVelocity(
      ammo,
      mods.effectiveBarrelLengthMm,
      mods.velocityDeltaMs,
      ballisticsSettings.subsonicOverrideMs
    );

    const projectiles: LaunchConditions[] = [];
    const dispSigmaRad =
      ballisticsSettings.deterministicZeroDispersion
        ? 0
        : ammo.baselineDispersionMil * mods.dispersionMultiplier * MIL_TO_RAD;

    for (let p = 0; p < ammo.projectileCount; p++) {
      let deltaX = 0;
      let deltaY = 0;
      let velSd = 0;

      if (!ballisticsSettings.deterministicZeroDispersion) {
        const g2 = this.prng.nextGaussian2D();
        deltaX = g2.x * dispSigmaRad;
        deltaY = g2.y * dispSigmaRad;
        velSd = this.prng.nextGaussian() * ammo.velocitySdMs;
      }

      const launchPitch =
        boreAngles.pitchRad + mods.harmonicPoiShiftMil.y * MIL_TO_RAD + deltaY;
      const launchYaw =
        boreAngles.yawRad + mods.harmonicPoiShiftMil.x * MIL_TO_RAD + deltaX;

      const direction = computeBoreDirection(launchPitch, launchYaw);
      const initialVelocityMs = Math.max(1, baseVelocity + velSd);
      const muzzleKineticEnergyJ = computeKineticEnergyJoules(
        ammo.projectileMassKg,
        initialVelocityMs
      );

      projectiles.push({
        ammunition: ammo,
        origin,
        direction,
        initialVelocityMs,
        muzzleKineticEnergyJ,
        appliedBoreAngles: { pitchRad: launchPitch, yawRad: launchYaw },
      });
    }

    // Decoupled Recoil Output with bounded ±8% shot-to-shot PRNG variation
    const massScale = 3.5 / Math.max(1.0, mods.totalMassKg);
    const climbVar = 1 + this.prng.nextRange(-0.08, 0.08);
    const horizSign = this.prng.next() < 0.5 ? -1 : 1;
    const horizVar = 1 + this.prng.nextRange(-0.08, 0.08);
    const shakeVar = 1 + this.prng.nextRange(-0.08, 0.08);

    const recoil: RecoilOutput = {
      muzzleClimb:
        ammo.baselineMuzzleClimb * mods.muzzleClimbMultiplier * massScale * climbVar,
      horizontalRecoil:
        ammo.baselineMuzzleClimb *
        0.35 *
        mods.horizontalRecoilMultiplier *
        massScale *
        horizSign *
        horizVar,
      cameraShake:
        ammo.baselineCameraShake * mods.cameraShakeMultiplier * massScale * shakeVar,
    };

    const result: FireEventResult = { projectiles, recoil };
    this.lastFireResultInternal = result;

    this.log(
      'BASE_WEAPON',
      `Fired ${ammo.projectileCount}x ${ammo.calibre} @ ${projectiles[0].initialVelocityMs.toFixed(1)} m/s (${projectiles[0].muzzleKineticEnergyJ.toFixed(0)} J)`
    );

    // Post-fire action cycling driven strictly by ActionCycleType
    if (this.profile.actionCycleType === 'AUTOMATIC_CYCLING') {
      const cycleDuration = 60 / Math.max(1, this.profile.cyclicRpm);
      this.state.actionState = 'CYCLING';
      this.state.activeOperation = 'CYCLE_ACTION';
      this.runner.start('CYCLE_ACTION', cycleDuration, [
        { atNormalizedTime: 0.5, milestone: 'ACTION_BACK' },
        { atNormalizedTime: 1.0, milestone: 'ACTION_FORWARD' },
      ]);
    } else if (this.profile.actionCycleType === 'MANUAL_CYCLING') {
      if (!this.simSettings.manualWeaponManipulation) {
        this.startCycleAction();
      }
      // If manualWeaponManipulation === true, weapon waits for explicit MANIPULATE intent
    }
    // NON_CYCLING leaves actionState FORWARD (other chambers may still be fired)

    return result;
  }

  // --- Manipulation & Interruption ---

  private startManualCycle(): void {
    if (!this.state.equipped) return;
    if (this.state.activeOperation !== 'NONE') return;

    if (this.profile.actionCycleType === 'NON_CYCLING') {
      // For break-open, manipulate toggles or does nothing if closed; reload handles break-open
      return;
    }

    // If locked BACK (e.g. bolt catch release on empty/reloaded mag)
    if (this.state.actionState === 'BACK') {
      this.state.actionState = 'CYCLING';
      this.state.activeOperation = 'RELOAD_CHAMBER';
      this.runner.start('RELOAD_CHAMBER', this.profile.timings.actionToForward, [
        { atNormalizedTime: 1.0, milestone: 'ACTION_FORWARD' },
      ]);
      return;
    }

    this.startCycleAction();
  }

  private startCycleAction(): void {
    const { actionToBack, actionToForward } = this.profile.timings;
    const total = actionToBack + actionToForward;
    this.state.actionState = 'CYCLING';
    this.state.activeOperation = 'CYCLE_ACTION';
    this.runner.start('CYCLE_ACTION', total, [
      { atNormalizedTime: actionToBack / total, milestone: 'ACTION_BACK' },
      { atNormalizedTime: 1.0, milestone: 'ACTION_FORWARD' },
    ]);
  }

  private startReload(): void {
    if (!this.state.equipped) return;
    if (this.state.activeOperation !== 'NONE') return;

    const feed = this.profile.feedMechanism;

    if (feed === 'DETACHABLE_MAG') {
      if (!this.magazineProfile) return;
      if (this.state.insertedMagazine !== null) {
        this.state.activeOperation = 'RELOAD_REMOVE_MAG';
        this.runner.start('RELOAD_REMOVE_MAG', this.profile.timings.magRemove, [
          { atNormalizedTime: 1.0, milestone: 'MAGAZINE_REMOVED' },
        ]);
      } else {
        // Resuming from state where magazine is already removed!
        this.state.activeOperation = 'RELOAD_INSERT_MAG';
        this.runner.start('RELOAD_INSERT_MAG', this.profile.timings.magInsert, [
          { atNormalizedTime: 1.0, milestone: 'MAGAZINE_INSERTED' },
        ]);
      }
      return;
    }

    if (feed === 'INTERNAL_MAG') {
      const chambered = this.getActiveChamber().chambered;
      if (this.state.loadedShells >= this.profile.internalCapacity && chambered) {
        this.log('BASE_WEAPON', 'Internal magazine & chamber already full');
        return;
      }
      if (this.state.loadedShells < this.profile.internalCapacity) {
        this.state.actionState = 'BACK';
        this.state.activeOperation = 'RELOAD_SINGLE_ROUND';
        this.runner.start('RELOAD_SINGLE_ROUND', this.profile.timings.singleRoundInsert, [
          { atNormalizedTime: 1.0, milestone: 'ROUND_LOADED' },
        ]);
      } else if (!chambered) {
        this.state.actionState = 'CYCLING';
        this.state.activeOperation = 'RELOAD_CHAMBER';
        this.runner.start('RELOAD_CHAMBER', this.profile.timings.actionToForward, [
          { atNormalizedTime: 1.0, milestone: 'ACTION_FORWARD' },
        ]);
      }
      return;
    }

    if (feed === 'BREAK_OPEN') {
      const hasEmptyChamber = this.state.chambers.some((c) => !c.chambered);
      if (!hasEmptyChamber && !this.state.breakOpenState) {
        this.log('BASE_WEAPON', 'All chambers already loaded');
        return;
      }
      if (!this.state.breakOpenState) {
        this.state.activeOperation = 'RELOAD_BREAK_OPEN';
        this.runner.start('RELOAD_BREAK_OPEN', this.profile.timings.breakOpen, [
          { atNormalizedTime: 1.0, milestone: 'BREAK_OPENED' },
        ]);
      } else if (hasEmptyChamber) {
        this.state.activeOperation = 'RELOAD_BREAK_FILL';
        this.runner.start('RELOAD_BREAK_FILL', this.profile.timings.singleRoundInsert, [
          { atNormalizedTime: 1.0, milestone: 'ROUND_LOADED' },
        ]);
      } else {
        this.state.activeOperation = 'RELOAD_BREAK_CLOSE';
        this.runner.start('RELOAD_BREAK_CLOSE', this.profile.timings.breakClose, [
          { atNormalizedTime: 1.0, milestone: 'BREAK_CLOSED' },
        ]);
      }
    }
  }

  private interruptAndHolster(): void {
    const wasManipulating = this.runner.isRunning;
    const prevOp = this.state.activeOperation;
    if (wasManipulating) {
      this.runner.cancel();
      this.state.activeOperation = 'NONE';
      this.state.pendingResumeAfterEquip = true;
      // If action was mid-cycling, settle to BACK if not forward
      if (this.state.actionState === 'CYCLING') {
        this.state.actionState = 'BACK';
      }
    }
    this.state.triggerHeld = false;
    this.state.equipped = false;
    this.log(
      'BASE_WEAPON',
      `Holstered (interrupted ${prevOp}, mag=${this.state.insertedMagazine ? 'present' : 'null'})`
    );
  }

  private equipWeapon(): void {
    this.state.equipped = true;
    this.log('BASE_WEAPON', 'Equipped');

    if (this.state.pendingResumeAfterEquip) {
      if (!this.simSettings.manualWeaponManipulation) {
        this.state.pendingResumeAfterEquip = false;
        this.log('BASE_WEAPON', 'Auto-resuming interrupted reload');
        this.startReload();
      } else {
        this.log('BASE_WEAPON', 'Manual manipulation ON — awaiting explicit RELOAD');
      }
    }
  }

  /**
   * Authoritative state transitions triggered ONLY by ManipulationRunner milestones.
   */
  onMechanicalMilestone(milestone: MechanicalMilestone): void {
    this.log('MILESTONE', milestone);

    switch (milestone) {
      case 'ACTION_BACK': {
        this.state.actionState = 'BACK';
        // Eject any chambered round if manually cycling a loaded chamber
        const activeChamber = this.getActiveChamber();
        if (activeChamber.chambered) {
          activeChamber.chambered = false;
          activeChamber.chamberedAmmunition = null;
        }
        // Hold-open-on-empty check
        const hasFeedRound = this.hasRoundInFeedSource();
        if (this.profile.holdOpenOnEmpty && !hasFeedRound) {
          this.runner.cancel();
          this.state.actionState = 'BACK';
          this.state.lockedOpen = true;
          this.state.activeOperation = 'NONE';
          this.log('BASE_WEAPON', 'Action locked BACK (holdOpenOnEmpty)');
        }
        break;
      }

      case 'ACTION_FORWARD': {
        const activeChamber = this.getActiveChamber();
        if (!activeChamber.chambered) {
          const fedAmmo = this.consumeRoundFromFeedSource();
          if (fedAmmo) {
            activeChamber.chambered = true;
            activeChamber.chamberedAmmunition = fedAmmo;
          }
        }
        this.state.actionState = 'FORWARD';
        this.state.lockedOpen = false;
        this.state.activeOperation = 'NONE';
        break;
      }

      case 'MAGAZINE_REMOVED': {
        if (this.activeMagazineEntity) {
          this.activeMagazineEntity.setState('STORED');
          this.activeMagazineEntity = null;
        }
        this.state.insertedMagazine = null;
        // Chain immediately to inserting new magazine
        this.state.activeOperation = 'RELOAD_INSERT_MAG';
        this.runner.start('RELOAD_INSERT_MAG', this.profile.timings.magInsert, [
          { atNormalizedTime: 1.0, milestone: 'MAGAZINE_INSERTED' },
        ]);
        break;
      }

      case 'MAGAZINE_INSERTED': {
        if (this.magazineProfile) {
          const freshMag = new BaseMagazine(
            this.magazineProfile,
            this.defaultAmmunition,
            this.magazineProfile.capacity,
            'INSERTED'
          );
          this.activeMagazineEntity = freshMag;
          this.state.insertedMagazine = freshMag.runtime;
        }

        const chambered = this.getActiveChamber().chambered;
        if (!chambered) {
          if (this.state.actionState === 'BACK') {
            this.state.actionState = 'CYCLING';
            this.state.activeOperation = 'RELOAD_CHAMBER';
            this.runner.start('RELOAD_CHAMBER', this.profile.timings.actionToForward, [
              { atNormalizedTime: 1.0, milestone: 'ACTION_FORWARD' },
            ]);
          } else {
            this.startCycleAction();
          }
        } else {
          this.state.activeOperation = 'NONE';
        }
        break;
      }

      case 'ROUND_LOADED': {
        if (this.profile.feedMechanism === 'INTERNAL_MAG') {
          this.state.loadedShells = Math.min(
            this.profile.internalCapacity,
            this.state.loadedShells + 1
          );
          this.state.internalAmmunition = this.defaultAmmunition;

          if (this.state.loadedShells < this.profile.internalCapacity) {
            this.state.activeOperation = 'RELOAD_SINGLE_ROUND';
            this.runner.start(
              'RELOAD_SINGLE_ROUND',
              this.profile.timings.singleRoundInsert,
              [{ atNormalizedTime: 1.0, milestone: 'ROUND_LOADED' }]
            );
          } else if (
            !this.getActiveChamber().chambered ||
            this.state.actionState === 'BACK'
          ) {
            this.state.actionState = 'CYCLING';
            this.state.activeOperation = 'RELOAD_CHAMBER';
            this.runner.start(
              'RELOAD_CHAMBER',
              this.profile.timings.actionToForward,
              [{ atNormalizedTime: 1.0, milestone: 'ACTION_FORWARD' }]
            );
          } else {
            this.state.activeOperation = 'NONE';
          }
        } else if (this.profile.feedMechanism === 'BREAK_OPEN') {
          const emptySlot = this.state.chambers.find((c) => !c.chambered);
          if (emptySlot) {
            emptySlot.chambered = true;
            emptySlot.chamberedAmmunition = this.defaultAmmunition;
          }
          const stillEmpty = this.state.chambers.some((c) => !c.chambered);
          if (stillEmpty) {
            this.state.activeOperation = 'RELOAD_BREAK_FILL';
            this.runner.start(
              'RELOAD_BREAK_FILL',
              this.profile.timings.singleRoundInsert,
              [{ atNormalizedTime: 1.0, milestone: 'ROUND_LOADED' }]
            );
          } else {
            this.state.activeOperation = 'RELOAD_BREAK_CLOSE';
            this.runner.start(
              'RELOAD_BREAK_CLOSE',
              this.profile.timings.breakClose,
              [{ atNormalizedTime: 1.0, milestone: 'BREAK_CLOSED' }]
            );
          }
        }
        break;
      }

      case 'BREAK_OPENED': {
        this.state.breakOpenState = true;
        this.state.actionState = 'BACK';
        const hasEmpty = this.state.chambers.some((c) => !c.chambered);
        if (hasEmpty) {
          this.state.activeOperation = 'RELOAD_BREAK_FILL';
          this.runner.start(
            'RELOAD_BREAK_FILL',
            this.profile.timings.singleRoundInsert,
            [{ atNormalizedTime: 1.0, milestone: 'ROUND_LOADED' }]
          );
        } else {
          this.state.activeOperation = 'RELOAD_BREAK_CLOSE';
          this.runner.start(
            'RELOAD_BREAK_CLOSE',
            this.profile.timings.breakClose,
            [{ atNormalizedTime: 1.0, milestone: 'BREAK_CLOSED' }]
          );
        }
        break;
      }

      case 'BREAK_CLOSED': {
        this.state.breakOpenState = false;
        this.state.actionState = 'FORWARD';
        this.state.activeChamberIndex = 0;
        this.state.activeOperation = 'NONE';
        break;
      }
    }
  }

  private hasRoundInFeedSource(): boolean {
    if (this.profile.feedMechanism === 'DETACHABLE_MAG') {
      return (
        this.activeMagazineEntity !== null && !this.activeMagazineEntity.isEmpty
      );
    }
    if (this.profile.feedMechanism === 'INTERNAL_MAG') {
      return this.state.loadedShells > 0;
    }
    return false;
  }

  private consumeRoundFromFeedSource(): Ammunition | null {
    if (this.profile.feedMechanism === 'DETACHABLE_MAG') {
      if (!this.activeMagazineEntity) return null;
      return this.activeMagazineEntity.consumeRound();
    }
    if (this.profile.feedMechanism === 'INTERNAL_MAG') {
      if (this.state.loadedShells <= 0) return null;
      this.state.loadedShells -= 1;
      return this.state.internalAmmunition ?? this.defaultAmmunition;
    }
    return null;
  }

  private log(source: WeaponEventLogEntry['source'], message: string): void {
    this.eventLogInternal.push({
      timestampSec: this.simClockSec,
      source,
      message,
    });
    if (this.eventLogInternal.length > MAX_EVENT_LOG) {
      this.eventLogInternal.shift();
    }
  }
}
