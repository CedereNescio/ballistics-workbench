// Pure simulation contracts — ZERO Three.js or DOM imports allowed.
// Right-Handed SI Metric (matches Three.js & Godot):
// +X = Right, +Y = Up, -Z = Forward (Downrange)

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Vec2 {
  x: number;
  y: number;
}

// --- Angular Constants ---
export const MIL_TO_RAD = 0.001;
export const RAD_TO_MIL = 1000;
export const CLICK_MIL = 0.1;
export const CLICK_RAD = CLICK_MIL * MIL_TO_RAD;
export const MOA_TO_RAD = Math.PI / 10800;
export const RAD_TO_MOA = 10800 / Math.PI;

// --- Core Weapon Enums ---

export type ActionCycleType =
  | 'AUTOMATIC_CYCLING'
  | 'MANUAL_CYCLING'
  | 'NON_CYCLING';

export type ActionState = 'FORWARD' | 'CYCLING' | 'BACK';

export type FireControlCapability = 'SEMI' | 'FULL_AUTO' | 'SELECT_FIRE';
export type FireMode = 'SEMI' | 'FULL_AUTO';

export type FeedMechanismType =
  | 'DETACHABLE_MAG'
  | 'INTERNAL_MAG'
  | 'BREAK_OPEN';

export type MagazineState = 'INSERTED' | 'STORED' | 'DROPPED';

export type GenericInputIntent =
  | 'PRIMARY_PRESSED'
  | 'PRIMARY_RELEASED'
  | 'MANIPULATE'
  | 'RELOAD'
  | 'TOGGLE_FIRE_MODE'
  | 'SWITCH_SIGHT'
  | 'INTERRUPT_HOLSTER'
  | 'EQUIP';

export type MechanicalMilestone =
  | 'ACTION_BACK'
  | 'ACTION_FORWARD'
  | 'MAGAZINE_REMOVED'
  | 'MAGAZINE_INSERTED'
  | 'ROUND_LOADED'
  | 'BREAK_OPENED'
  | 'BREAK_CLOSED';

export type ManipulationOperation =
  | 'NONE'
  | 'CYCLE_ACTION'
  | 'RELOAD_REMOVE_MAG'
  | 'RELOAD_INSERT_MAG'
  | 'RELOAD_CHAMBER'
  | 'RELOAD_SINGLE_ROUND'
  | 'RELOAD_BREAK_OPEN'
  | 'RELOAD_BREAK_FILL'
  | 'RELOAD_BREAK_CLOSE';

// --- Optics & Zeroing Contracts (FFP MIL Standardized) ---

export type ZeroingMode = 'FIXED' | 'STEPPED_METERS' | 'ANGULAR_MIL';
export type ReticleStyle = 'MIL_HASH_TREE' | 'MIL_CROSSHAIR' | 'RED_DOT' | 'IRONS';

export interface OpticProfile {
  readonly id: string;
  readonly displayName: string;
  readonly zeroingMode: ZeroingMode;
  readonly reticleStyle: ReticleStyle;
  readonly minZoom: number;
  readonly maxZoom: number;
  readonly baseVerticalFovDeg: number;        // 1x reference vFOV (e.g. 45 deg)
  readonly heightOverBoreMeters: number;      // + = sight above bore
  readonly lateralOffsetMeters: number;       // + = sight right of bore (e.g. +0.032)
  readonly muzzleForwardOffsetMeters: number; // + = muzzle distance in front of optic (-Z)
  readonly baseZeroDistanceMeters: number;
  readonly steppedDistancesMeters: readonly number[]; // Used when STEPPED_METERS
  readonly clickValueMil: number;             // Standard: 0.1 MIL
  readonly elevationTravelMil: { readonly min: number; readonly max: number };
  readonly windageTravelMil: { readonly min: number; readonly max: number };
  readonly massKg: number;
}

export interface BoreConvergenceAngles {
  pitchRad: number; // + = bore pitched up relative to LOS
  yawRad: number;   // + = bore yawed right relative to LOS
}

export interface SightSocketInstance {
  readonly socketId: string;
  readonly profile: OpticProfile;
  currentZoom: number;
  zeroedDistanceMeters: number;
  zeroedBaseAngles: BoreConvergenceAngles;
  steppedIndex: number;
  elevationClicks: number; // Integer 0.1 MIL clicks (ANGULAR_MIL)
  windageClicks: number;   // Integer 0.1 MIL clicks (ANGULAR_MIL)
}

// --- Ammunition, Magazine & Attachment Resources ---

export interface Ammunition {
  readonly id: string;
  readonly calibre: string;
  readonly projectileMassKg: number;          // Single projectile or pellet mass
  readonly referenceVelocityMs: number;       // At referenceBarrelLengthMm
  readonly referenceBarrelLengthMm: number;
  readonly velocityPerMmDelta: number;        // m/s per mm barrel length delta
  readonly velocitySdMs: number;              // Shot-to-shot muzzle velocity std dev
  readonly projectileCount: number;           // 1 for bullet, >1 for shot shell
  readonly baselineDispersionMil: number;     // Intrinsic angular dispersion (1-sigma MIL)
  readonly dragCoefficientK: number;          // Quadratic drag constant (1/m)
  readonly baselineMuzzleClimb: number;
  readonly baselineCameraShake: number;
  // Kinetic energy is NEVER stored — always derived via computeKineticEnergyJoules()
}

export interface MagazineProfile {
  readonly id: string;
  readonly calibre: string;
  readonly capacity: number;
  readonly emptyWeightKg: number;
}

export interface MagazineRuntimeState {
  readonly instanceId: string;
  readonly profile: MagazineProfile;
  readonly ammunition: Ammunition;
  currentRounds: number;
  state: MagazineState;
}

export interface AttachmentModifier {
  readonly id: string;
  readonly label: string;
  readonly massKg: number;
  readonly effectiveBarrelLengthDeltaMm: number;
  readonly velocityDeltaMs: number;           // Suppressors: positive freebore boost
  readonly dispersionMultiplier: number;      // 1.0 = neutral
  readonly harmonicPoiShiftMil: Vec2;         // { x: right+, y: up+ } in MILs
  readonly muzzleClimbMultiplier: number;
  readonly horizontalRecoilMultiplier: number;
  readonly cameraShakeMultiplier: number;
  readonly soundSignatureMultiplier: number;
}

// Cached aggregated modifiers on BaseWeapon — recalculated ONLY on loadout/state change
export interface CachedWeaponModifiers {
  readonly revision: number;
  readonly totalMassKg: number;
  readonly effectiveBarrelLengthMm: number;
  readonly velocityDeltaMs: number;
  readonly dispersionMultiplier: number;
  readonly harmonicPoiShiftMil: Vec2;
  readonly muzzleClimbMultiplier: number;
  readonly horizontalRecoilMultiplier: number;
  readonly cameraShakeMultiplier: number;
  readonly soundSignatureMultiplier: number;
}

export interface ManipulationTimingsSec {
  readonly actionToBack: number;
  readonly actionToForward: number;
  readonly magRemove: number;
  readonly magInsert: number;
  readonly singleRoundInsert: number;
  readonly breakOpen: number;
  readonly breakClose: number;
}

export interface WeaponProfile {
  readonly id: string;
  readonly displayName: string;
  readonly actionCycleType: ActionCycleType;
  readonly feedMechanism: FeedMechanismType;
  readonly fireControl: FireControlCapability;
  readonly acceptedCalibre: string;
  readonly barrelLengthMm: number;
  readonly baseMassKg: number;
  readonly chamberCount: number;              // 1 conventional, 2 double-barrel
  readonly internalCapacity: number;          // Used by INTERNAL_MAG
  readonly cyclicRpm: number;
  readonly holdOpenOnEmpty: boolean;
  readonly timings: ManipulationTimingsSec;
  // No generic "accuracy" stat lives on WeaponProfile.
}

// --- Authoritative Weapon & Manipulation State ---

export interface ChamberSlot {
  chambered: boolean;
  chamberedAmmunition: Ammunition | null;
}

export interface ManipulationProgress {
  readonly operation: ManipulationOperation;
  readonly phaseProgress: number;             // 0..1 for schematic bolt/mag interpolation
}

export interface WeaponSimulationSettings {
  manualWeaponManipulation: boolean;
}

export interface WeaponState {
  equipped: boolean;
  actionState: ActionState;
  selectedFireMode: FireMode;
  triggerHeld: boolean;
  triggerConsumedForSemi: boolean;
  chambers: ChamberSlot[];
  activeChamberIndex: number;
  insertedMagazine: MagazineRuntimeState | null;
  loadedShells: number;                       // Used by INTERNAL_MAG
  internalAmmunition: Ammunition | null;
  breakOpenState: boolean;                    // Used by BREAK_OPEN
  activeOperation: ManipulationOperation;
  pendingResumeAfterEquip: boolean;
  lockedOpen: boolean;
  activeSightIndex: number;
}

// --- Firing Boundary Outputs ---

export interface LaunchConditions {
  readonly ammunition: Ammunition;
  readonly origin: Vec3;                      // Muzzle position relative to active LOS
  readonly direction: Vec3;                   // Normalized (convergence + POI + dispersion)
  readonly initialVelocityMs: number;
  readonly muzzleKineticEnergyJ: number;      // Derived: 0.5 * m * v^2
  readonly appliedBoreAngles: BoreConvergenceAngles;
}

export interface RecoilOutput {
  readonly muzzleClimb: number;
  readonly horizontalRecoil: number;
  readonly cameraShake: number;
}

export interface FireEventResult {
  readonly projectiles: LaunchConditions[];   // 1 entry for bullet, N entries for shot pellets
  readonly recoil: RecoilOutput;
}

export interface WeaponEventLogEntry {
  readonly timestampSec: number;
  readonly source: 'INPUT' | 'BASE_WEAPON' | 'OPTIC' | 'MILESTONE' | 'PROJECTILE';
  readonly message: string;
}

// --- Ballistics, Trajectories, Group Stats & DOPE ---

export interface BallisticsSettings {
  simplifiedNoWind: boolean;
  windVectorMs: Vec3;                         // Ignored when simplifiedNoWind === true
  gravityMs2: number;                         // Default: -9.81
  maxRangeMeters: number;                     // Default: 5000
  minEnergyJoules: number;                    // Default: 5
  deterministicZeroDispersion: boolean;       // Forces dispersion = 0 & velocitySd = 0
  dispersionSeed: number;                     // Mulberry32 PRNG seed
  subsonicOverrideMs: number | null;          // Optional toggle (e.g. 315 m/s) for suppressed drop tests
}

export interface TrajectorySample {
  readonly position: Vec3;
  readonly velocityMs: number;
  readonly kineticEnergyJ: number;
  readonly timeSec: number;
}

export interface ImpactTelemetry {
  readonly projectileId: number;
  readonly calibre: string;
  readonly hitSurface: 'CALIBRATION_BOARD' | 'GROUND';
  readonly distanceMeters: number;
  readonly timeOfFlightSec: number;
  readonly offsetFromPoaCm: Vec2;             // { x: right+, y: up+ } relative to LOS (0,0)
  readonly offsetFromPoaMil: Vec2;            // Exact angular offset at target distance
  readonly impactVelocityMs: number;
  readonly impactKineticEnergyJ: number;
  readonly impactPoint: Vec3;
}

export interface GroupStats {
  readonly shotCount: number;
  readonly distanceMeters: number;
  readonly extremeSpreadMil: number;
  readonly extremeSpreadMoa: number;
  readonly meanRadiusCm: number;
  readonly meanPointOfImpactCm: Vec2;
}

export interface DopeEntry {
  readonly distanceMeters: number;
  readonly timeOfFlightSec: number;
  readonly dropCm: number;                    // Relative to LOS (negative = low)
  readonly dropMil: number;
  readonly windDriftCm: number;               // Relative to LOS (positive = right)
  readonly windDriftMil: number;
  readonly requiredElevationClicks: number;   // + = dial UP to center POI
  readonly requiredWindageClicks: number;     // + = dial RIGHT to center POI
  readonly remainingVelocityMs: number;
  readonly remainingKineticEnergyJ: number;
}

export function computeKineticEnergyJoules(
  massKg: number,
  velocityMs: number
): number {
  return 0.5 * massKg * velocityMs * velocityMs;
}
