// Exact physical constants from SPEC.md Section 4 — ZERO Three.js or DOM imports.

import {
  Ammunition,
  AttachmentModifier,
  BallisticsSettings,
  MagazineProfile,
  OpticProfile,
  WeaponProfile,
} from './types.ts';

// --- Ammunition Presets (No stored KE — always derived) ---

export const AMMO_556_NATO: Ammunition = {
  id: 'ammo-556x45',
  calibre: '5.56x45mm',
  projectileMassKg: 0.00402,
  referenceVelocityMs: 915,
  referenceBarrelLengthMm: 508,
  velocityPerMmDelta: 0.65,
  velocitySdMs: 4.5,
  projectileCount: 1,
  baselineDispersionMil: 0.22,
  dragCoefficientK: 0.00145,
  baselineMuzzleClimb: 1.0,
  baselineCameraShake: 0.8,
};

export const AMMO_338_LM: Ammunition = {
  id: 'ammo-338lm',
  calibre: '.338 Lapua Magnum',
  projectileMassKg: 0.0162,
  referenceVelocityMs: 900,
  referenceBarrelLengthMm: 686,
  velocityPerMmDelta: 0.45,
  velocitySdMs: 3.0,
  projectileCount: 1,
  baselineDispersionMil: 0.08,
  dragCoefficientK: 0.0005,
  baselineMuzzleClimb: 2.8,
  baselineCameraShake: 2.2,
};

export const AMMO_12GA_00BUCK: Ammunition = {
  id: 'ammo-12ga-00buck',
  calibre: '12ga 00 Buck',
  projectileMassKg: 0.00349,
  referenceVelocityMs: 404,
  referenceBarrelLengthMm: 508,
  velocityPerMmDelta: 0.1,
  velocitySdMs: 6.0,
  projectileCount: 8,
  baselineDispersionMil: 4.5,
  dragCoefficientK: 0.0042,
  baselineMuzzleClimb: 2.4,
  baselineCameraShake: 1.9,
};

// --- Magazine Profiles ---

export const MAG_556_30RD: MagazineProfile = {
  id: 'mag-556-30',
  calibre: '5.56x45mm',
  capacity: 30,
  emptyWeightKg: 0.12,
};

// --- Optic / Sight Profiles ---

export const OPTIC_LPVO_1_8X: OpticProfile = {
  id: 'optic-lpvo-1-8x',
  displayName: 'LPVO 1–8x MIL',
  zeroingMode: 'ANGULAR_MIL',
  reticleStyle: 'MIL_HASH_TREE',
  minZoom: 1,
  maxZoom: 8,
  baseVerticalFovDeg: 45,
  heightOverBoreMeters: 0.068,
  lateralOffsetMeters: 0,
  muzzleForwardOffsetMeters: 0.5,
  baseZeroDistanceMeters: 100,
  steppedDistancesMeters: [100],
  clickValueMil: 0.1,
  elevationTravelMil: { min: -2, max: 15 },
  windageTravelMil: { min: -8, max: 8 },
  massKg: 0.55,
};

export const OPTIC_OFFSET_RED_DOT: OpticProfile = {
  id: 'optic-offset-red-dot',
  displayName: 'Offset 45° Red Dot',
  zeroingMode: 'FIXED',
  reticleStyle: 'RED_DOT',
  minZoom: 1,
  maxZoom: 1,
  baseVerticalFovDeg: 45,
  heightOverBoreMeters: 0.048,
  lateralOffsetMeters: 0.032,
  muzzleForwardOffsetMeters: 0.5,
  baseZeroDistanceMeters: 50,
  steppedDistancesMeters: [50],
  clickValueMil: 0.1,
  elevationTravelMil: { min: 0, max: 0 },
  windageTravelMil: { min: 0, max: 0 },
  massKg: 0.11,
};

export const OPTIC_PRECISION_4_16X: OpticProfile = {
  id: 'optic-precision-4-16x',
  displayName: 'Precision 4–16x MIL',
  zeroingMode: 'ANGULAR_MIL',
  reticleStyle: 'MIL_HASH_TREE',
  minZoom: 4,
  maxZoom: 16,
  baseVerticalFovDeg: 45,
  heightOverBoreMeters: 0.052,
  lateralOffsetMeters: 0,
  muzzleForwardOffsetMeters: 0.68,
  baseZeroDistanceMeters: 100,
  steppedDistancesMeters: [100],
  clickValueMil: 0.1,
  elevationTravelMil: { min: -2, max: 45 },
  windageTravelMil: { min: -10, max: 10 },
  massKg: 0.92,
};

export const OPTIC_TANGENT_IRONS: OpticProfile = {
  id: 'optic-tangent-irons',
  displayName: 'Tangent Irons',
  zeroingMode: 'STEPPED_METERS',
  reticleStyle: 'IRONS',
  minZoom: 1,
  maxZoom: 1,
  baseVerticalFovDeg: 45,
  heightOverBoreMeters: 0.042,
  lateralOffsetMeters: 0,
  muzzleForwardOffsetMeters: 0.68,
  baseZeroDistanceMeters: 100,
  steppedDistancesMeters: [100, 200, 300, 400, 500],
  clickValueMil: 0.1,
  elevationTravelMil: { min: 0, max: 0 },
  windageTravelMil: { min: 0, max: 0 },
  massKg: 0.08,
};

export const OPTIC_BEAD_SIGHT: OpticProfile = {
  id: 'optic-bead-sight',
  displayName: 'Bead Sight',
  zeroingMode: 'FIXED',
  reticleStyle: 'IRONS',
  minZoom: 1,
  maxZoom: 1,
  baseVerticalFovDeg: 45,
  heightOverBoreMeters: 0.022,
  lateralOffsetMeters: 0,
  muzzleForwardOffsetMeters: 0.68,
  baseZeroDistanceMeters: 35,
  steppedDistancesMeters: [35],
  clickValueMil: 0.1,
  elevationTravelMil: { min: 0, max: 0 },
  windageTravelMil: { min: 0, max: 0 },
  massKg: 0.02,
};

// --- Muzzle Devices ---

export const MUZZLE_NONE: AttachmentModifier = {
  id: 'muzzle-none',
  label: 'None',
  massKg: 0,
  effectiveBarrelLengthDeltaMm: 0,
  velocityDeltaMs: 0,
  dispersionMultiplier: 1.0,
  harmonicPoiShiftMil: { x: 0, y: 0 },
  muzzleClimbMultiplier: 1.0,
  horizontalRecoilMultiplier: 1.0,
  cameraShakeMultiplier: 1.0,
  soundSignatureMultiplier: 1.0,
};

export const MUZZLE_SUPPRESSOR: AttachmentModifier = {
  id: 'muzzle-suppressor',
  label: 'Suppressor',
  massKg: 0.42,
  effectiveBarrelLengthDeltaMm: 0,
  velocityDeltaMs: 12,
  dispersionMultiplier: 0.95,
  harmonicPoiShiftMil: { x: 0.25, y: -0.45 },
  muzzleClimbMultiplier: 0.8,
  horizontalRecoilMultiplier: 0.85,
  cameraShakeMultiplier: 0.7,
  soundSignatureMultiplier: 0.25,
};

export const MUZZLE_BRAKE: AttachmentModifier = {
  id: 'muzzle-brake',
  label: 'Muzzle Brake',
  massKg: 0.14,
  effectiveBarrelLengthDeltaMm: 0,
  velocityDeltaMs: 0,
  dispersionMultiplier: 1.0,
  harmonicPoiShiftMil: { x: 0, y: 0.1 },
  muzzleClimbMultiplier: 0.55,
  horizontalRecoilMultiplier: 0.75,
  cameraShakeMultiplier: 1.25,
  soundSignatureMultiplier: 1.35,
};

export const MUZZLE_DEVICES: readonly AttachmentModifier[] = [
  MUZZLE_NONE,
  MUZZLE_SUPPRESSOR,
  MUZZLE_BRAKE,
];

// --- Weapon Profiles ---

export const WEAPON_CARBINE_556: WeaponProfile = {
  id: 'carbine-556',
  displayName: 'Carbine 5.56',
  actionCycleType: 'AUTOMATIC_CYCLING',
  feedMechanism: 'DETACHABLE_MAG',
  fireControl: 'SELECT_FIRE',
  acceptedCalibre: '5.56x45mm',
  barrelLengthMm: 368,
  baseMassKg: 3.1,
  chamberCount: 1,
  internalCapacity: 0,
  cyclicRpm: 750,
  holdOpenOnEmpty: true,
  timings: {
    actionToBack: 0.22,
    actionToForward: 0.18,
    magRemove: 0.45,
    magInsert: 0.55,
    singleRoundInsert: 0.4,
    breakOpen: 0.4,
    breakClose: 0.35,
  },
};

export const WEAPON_BOLT_338: WeaponProfile = {
  id: 'bolt-338lm',
  displayName: 'Bolt Rifle .338 LM',
  actionCycleType: 'MANUAL_CYCLING',
  feedMechanism: 'INTERNAL_MAG',
  fireControl: 'SEMI',
  acceptedCalibre: '.338 Lapua Magnum',
  barrelLengthMm: 686,
  baseMassKg: 6.2,
  chamberCount: 1,
  internalCapacity: 5,
  cyclicRpm: 45,
  holdOpenOnEmpty: false,
  timings: {
    actionToBack: 0.35,
    actionToForward: 0.35,
    magRemove: 0.45,
    magInsert: 0.55,
    singleRoundInsert: 0.45,
    breakOpen: 0.4,
    breakClose: 0.35,
  },
};

export const WEAPON_DOUBLE_BARREL_12GA: WeaponProfile = {
  id: 'double-barrel-12ga',
  displayName: 'Double-Barrel 12ga',
  actionCycleType: 'NON_CYCLING',
  feedMechanism: 'BREAK_OPEN',
  fireControl: 'SEMI',
  acceptedCalibre: '12ga 00 Buck',
  barrelLengthMm: 711,
  baseMassKg: 3.3,
  chamberCount: 2,
  internalCapacity: 0,
  cyclicRpm: 120,
  holdOpenOnEmpty: false,
  timings: {
    actionToBack: 0.3,
    actionToForward: 0.3,
    magRemove: 0.4,
    magInsert: 0.5,
    singleRoundInsert: 0.42,
    breakOpen: 0.45,
    breakClose: 0.4,
  },
};

// --- Preset Bundles ---

export interface WeaponPresetBundle {
  readonly id: string;
  readonly profile: WeaponProfile;
  readonly ammunition: Ammunition;
  readonly magazineProfile: MagazineProfile | null;
  readonly optics: readonly OpticProfile[];
  readonly barrelLengthRangeMm: { readonly min: number; readonly max: number };
}

export const WEAPON_PRESETS: readonly WeaponPresetBundle[] = [
  {
    id: 'carbine-556',
    profile: WEAPON_CARBINE_556,
    ammunition: AMMO_556_NATO,
    magazineProfile: MAG_556_30RD,
    optics: [OPTIC_LPVO_1_8X, OPTIC_OFFSET_RED_DOT],
    barrelLengthRangeMm: { min: 260, max: 550 },
  },
  {
    id: 'bolt-338lm',
    profile: WEAPON_BOLT_338,
    ammunition: AMMO_338_LM,
    magazineProfile: null,
    optics: [OPTIC_PRECISION_4_16X, OPTIC_TANGENT_IRONS],
    barrelLengthRangeMm: { min: 508, max: 762 },
  },
  {
    id: 'double-barrel-12ga',
    profile: WEAPON_DOUBLE_BARREL_12GA,
    ammunition: AMMO_12GA_00BUCK,
    magazineProfile: null,
    optics: [OPTIC_BEAD_SIGHT],
    barrelLengthRangeMm: { min: 457, max: 812 },
  },
];

export function createDefaultBallisticsSettings(): BallisticsSettings {
  return {
    simplifiedNoWind: false,
    windVectorMs: { x: 0, y: 0, z: 0 },
    gravityMs2: -9.81,
    maxRangeMeters: 5000,
    minEnergyJoules: 5,
    deterministicZeroDispersion: false,
    dispersionSeed: 1337,
    subsonicOverrideMs: null,
  };
}
