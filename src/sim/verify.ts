// Automated headless verification suite (npm run verify-sim) — ZERO Three.js or DOM imports.
// Validates all 7 assertion groups in SPEC.md Section 6.

import { BaseWeapon } from './BaseWeapon.ts';
import { ProjectileSystem } from './ProjectileSystem.ts';
import { calculateDopeTable } from './DopeCalculator.ts';
import {
  MUZZLE_NONE,
  MUZZLE_SUPPRESSOR,
  WEAPON_PRESETS,
  createDefaultBallisticsSettings,
} from './presets.ts';
import { BallisticsSettings, ImpactTelemetry } from './types.ts';

let passedAssertions = 0;
let failedAssertions = 0;

function assert(condition: boolean, label: string, detail?: string): void {
  if (condition) {
    passedAssertions++;
    console.log(`  [PASS] ${label}${detail ? ` — ${detail}` : ''}`);
  } else {
    failedAssertions++;
    console.error(`  [FAIL] ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

function advanceWeapon(
  weapon: BaseWeapon,
  totalSec: number,
  settings: BallisticsSettings,
  stepSec = 0.01
): void {
  let remaining = totalSec;
  while (remaining > 1e-9) {
    const dt = Math.min(stepSec, remaining);
    weapon.update(dt, settings);
    remaining -= dt;
  }
}

function fireSingleAndMeasure(
  weapon: BaseWeapon,
  targetDistanceMeters: number,
  settings: BallisticsSettings
): { impact: ImpactTelemetry; muzzleVelMs: number; muzzleKeJ: number; massKg: number } {
  // Ensure weapon is chambered & ready
  if (!weapon.getActiveChamber().chambered) {
    weapon.handleIntent('RELOAD', settings);
    advanceWeapon(weapon, 5.0, settings);
  }
  const sys = new ProjectileSystem();
  const fireRes = weapon.handleIntent('PRIMARY_PRESSED', settings);
  weapon.handleIntent('PRIMARY_RELEASED', settings);
  if (!fireRes || fireRes.projectiles.length === 0) {
    throw new Error(`Expected weapon ${weapon.profile.displayName} to fire`);
  }
  const lc = fireRes.projectiles[0];
  sys.spawn(fireRes.projectiles);
  const impacts = sys.flushAll(targetDistanceMeters, settings);
  if (impacts.length === 0) {
    throw new Error(`Projectile failed to reach ${targetDistanceMeters} m`);
  }
  // Finish any automatic/manual cycling before returning
  advanceWeapon(weapon, 1.5, settings);
  return {
    impact: impacts[0],
    muzzleVelMs: lc.initialVelocityMs,
    muzzleKeJ: lc.muzzleKineticEnergyJ,
    massKg: lc.ammunition.projectileMassKg,
  };
}

function checkChamberInvariant(weapon: BaseWeapon): boolean {
  return weapon.state.chambers.every(
    (c) => (c.chambered === false) === (c.chamberedAmmunition === null)
  );
}

// ============================================================================
// Group 1: 3-Weapon Lifecycle
// ============================================================================
console.log('\n=== 1. 3-Weapon Lifecycle ===');
{
  const settings = createDefaultBallisticsSettings();

  // 1a. Carbine 5.56
  const carbine = new BaseWeapon(WEAPON_PRESETS[0], settings);
  const carbineFire = carbine.handleIntent('PRIMARY_PRESSED', settings);
  carbine.handleIntent('PRIMARY_RELEASED', settings);
  assert(carbineFire !== null && carbineFire.projectiles.length === 1, 'Carbine 5.56 fires 1 projectile');
  assert(carbine.state.actionState === 'CYCLING', 'Carbine enters CYCLING immediately after shot');
  assert(checkChamberInvariant(carbine), 'Carbine chamber invariant holds mid-cycle');
  advanceWeapon(carbine, 0.2, settings);
  assert(
    carbine.state.actionState === 'FORWARD' && carbine.getActiveChamber().chambered,
    'Carbine completes auto-cycle and chambers next round',
    `mag=${carbine.getReserveInWeaponCount()}`
  );

  // 1b. Bolt Rifle .338 LM
  const bolt = new BaseWeapon(WEAPON_PRESETS[1], settings);
  const boltFire = bolt.handleIntent('PRIMARY_PRESSED', settings);
  bolt.handleIntent('PRIMARY_RELEASED', settings);
  assert(boltFire !== null && boltFire.projectiles.length === 1, 'Bolt Rifle .338 LM fires 1 projectile');
  advanceWeapon(bolt, 1.0, settings);
  assert(
    bolt.state.actionState === 'FORWARD' && bolt.getActiveChamber().chambered,
    'Bolt Rifle cycles and feeds from internal magazine',
    `internal=${bolt.getReserveInWeaponCount()}`
  );

  // 1c. Double-Barrel 12ga
  const dbl = new BaseWeapon(WEAPON_PRESETS[2], settings);
  const shot1 = dbl.handleIntent('PRIMARY_PRESSED', settings);
  dbl.handleIntent('PRIMARY_RELEASED', settings);
  assert(shot1 !== null && shot1.projectiles.length === 8, 'Double-Barrel 12ga spawns 8 pellets on barrel 1');
  assert(dbl.state.actionState === 'FORWARD', 'NON_CYCLING stays FORWARD after barrel 1');
  const shot2 = dbl.handleIntent('PRIMARY_PRESSED', settings);
  dbl.handleIntent('PRIMARY_RELEASED', settings);
  assert(shot2 !== null && shot2.projectiles.length === 8, 'Double-Barrel 12ga spawns 8 pellets on barrel 2');
  const dryShot = dbl.handleIntent('PRIMARY_PRESSED', settings);
  dbl.handleIntent('PRIMARY_RELEASED', settings);
  assert(dryShot === null && dbl.getChamberedCount() === 0, 'Double-Barrel respects empty-chamber rule (dry fire)');
  assert(checkChamberInvariant(dbl), 'Double-Barrel chamber invariant holds when empty');
  dbl.handleIntent('RELOAD', settings);
  advanceWeapon(dbl, 0.5, settings);
  assert(dbl.state.breakOpenState === true, 'Double-Barrel opens breech on BREAK_OPENED');
  advanceWeapon(dbl, 2.0, settings);
  assert(
    !dbl.state.breakOpenState && dbl.getChamberedCount() === 2 && dbl.state.actionState === 'FORWARD',
    'Double-Barrel completes break-open reload to 2/2 chambers'
  );
}

// ============================================================================
// Group 2: Hold-Open & Reload Interruption
// ============================================================================
console.log('\n=== 2. Hold-Open & Reload Interruption ===');
{
  const settings = createDefaultBallisticsSettings();

  // 2a. Hold-open on empty mag
  const carbine = new BaseWeapon(WEAPON_PRESETS[0], settings);
  // Drain magazine to 0, leaving only 1 in chamber
  carbine.state.insertedMagazine!.currentRounds = 0;
  const lastShot = carbine.handleIntent('PRIMARY_PRESSED', settings);
  carbine.handleIntent('PRIMARY_RELEASED', settings);
  assert(lastShot !== null, 'Carbine fires final chambered round on empty mag');
  advanceWeapon(carbine, 0.2, settings);
  assert(
    carbine.state.actionState === 'BACK' && carbine.state.lockedOpen && !carbine.getActiveChamber().chambered,
    'Carbine locks BACK on empty magazine (holdOpenOnEmpty=true)'
  );

  // 2b. Interrupt Carbine reload after MAGAZINE_REMOVED with manualWeaponManipulation = false
  carbine.simSettings.manualWeaponManipulation = false;
  carbine.handleIntent('RELOAD', settings);
  // magRemove is 0.45s; advance 0.50s so MAGAZINE_REMOVED has committed and RELOAD_INSERT_MAG is in progress
  advanceWeapon(carbine, 0.5, settings);
  assert(
    carbine.state.insertedMagazine === null && carbine.state.activeOperation === 'RELOAD_INSERT_MAG',
    'MAGAZINE_REMOVED committed; currently in RELOAD_INSERT_MAG'
  );
  carbine.handleIntent('INTERRUPT_HOLSTER', settings);
  assert(
    !carbine.state.equipped &&
      carbine.state.insertedMagazine === null &&
      carbine.state.activeOperation === 'NONE',
    'INTERRUPT_HOLSTER cancels runner while retaining insertedMagazine === null'
  );
  carbine.handleIntent('EQUIP', settings);
  assert(
    carbine.state.equipped && carbine.state.activeOperation === 'RELOAD_INSERT_MAG',
    'EQUIP with manualWeaponManipulation=false auto-resumes at RELOAD_INSERT_MAG'
  );
  advanceWeapon(carbine, 1.5, settings);
  assert(
    carbine.state.insertedMagazine !== null &&
      carbine.getActiveChamber().chambered &&
      carbine.state.actionState === 'FORWARD',
    'Auto-resumed Carbine reload completes to chambered + FORWARD',
    `mag=${carbine.getReserveInWeaponCount()}`
  );

  // 2c. Interrupt Carbine reload after MAGAZINE_REMOVED with manualWeaponManipulation = true
  carbine.simSettings.manualWeaponManipulation = true;
  carbine.handleIntent('RELOAD', settings);
  advanceWeapon(carbine, 0.5, settings);
  carbine.handleIntent('INTERRUPT_HOLSTER', settings);
  assert(carbine.state.insertedMagazine === null, 'Manual mode: insertedMagazine === null after interrupt');
  carbine.handleIntent('EQUIP', settings);
  assert(
    carbine.state.activeOperation === 'NONE' && carbine.state.insertedMagazine === null,
    'EQUIP with manualWeaponManipulation=true does NOT auto-resume reload'
  );
  carbine.handleIntent('RELOAD', settings);
  assert(
    carbine.state.activeOperation === 'RELOAD_INSERT_MAG',
    'Explicit RELOAD resumes cleanly at RELOAD_INSERT_MAG'
  );
  advanceWeapon(carbine, 1.5, settings);
  assert(
    carbine.state.insertedMagazine !== null && carbine.getActiveChamber().chambered,
    'Manual-resumed Carbine reload completes cleanly'
  );

  // 2d. Bolt Rifle manualWeaponManipulation OFF vs ON
  const boltOff = new BaseWeapon(WEAPON_PRESETS[1], settings, { manualWeaponManipulation: false });
  boltOff.handleIntent('PRIMARY_PRESSED', settings);
  boltOff.handleIntent('PRIMARY_RELEASED', settings);
  assert(boltOff.state.activeOperation === 'CYCLE_ACTION', 'Bolt Rifle auto-cycles when manualWeaponManipulation=false');
  advanceWeapon(boltOff, 1.0, settings);
  assert(boltOff.getActiveChamber().chambered, 'Bolt Rifle chambered after auto-cycle');

  const boltOn = new BaseWeapon(WEAPON_PRESETS[1], settings, { manualWeaponManipulation: true });
  boltOn.handleIntent('PRIMARY_PRESSED', settings);
  boltOn.handleIntent('PRIMARY_RELEASED', settings);
  advanceWeapon(boltOn, 1.0, settings);
  assert(
    !boltOn.getActiveChamber().chambered && boltOn.state.activeOperation === 'NONE',
    'Bolt Rifle waits for MANIPULATE when manualWeaponManipulation=true'
  );
  boltOn.handleIntent('MANIPULATE', settings);
  assert(boltOn.state.activeOperation === 'CYCLE_ACTION', 'MANIPULATE starts CYCLE_ACTION on Bolt Rifle');
  advanceWeapon(boltOn, 1.0, settings);
  assert(
    boltOn.getActiveChamber().chambered && boltOn.state.actionState === 'FORWARD',
    'Bolt Rifle chambered after manual MANIPULATE'
  );
}

// ============================================================================
// Group 3: HOB Parallax Proof
// ============================================================================
console.log('\n=== 3. HOB Parallax Proof (Carbine 5.56, 68 mm HOB, 100 m Zero) ===');
{
  const settings: BallisticsSettings = {
    ...createDefaultBallisticsSettings(),
    deterministicZeroDispersion: true,
    simplifiedNoWind: true,
  };
  const carbine = new BaseWeapon(WEAPON_PRESETS[0], settings);

  const hit100 = fireSingleAndMeasure(carbine, 100, settings);
  const err100Mm = Math.hypot(hit100.impact.impactPoint.x, hit100.impact.impactPoint.y) * 1000;
  assert(
    err100Mm <= 0.2,
    'Carbine 100 m zero hits within ±0.2 mm of (0, 0)',
    `ΔX=${(hit100.impact.impactPoint.x * 1000).toFixed(4)} mm, ΔY=${(hit100.impact.impactPoint.y * 1000).toFixed(4)} mm (err=${err100Mm.toFixed(4)} mm)`
  );

  const hit15 = fireSingleAndMeasure(carbine, 15, settings);
  const drop15Cm = hit15.impact.offsetFromPoaCm.y;
  assert(
    drop15Cm <= -4.0 && drop15Cm >= -5.5,
    'Carbine 15 m close-range HOB parallax hits between -4.0 and -5.5 cm low',
    `15 m ΔY=${drop15Cm.toFixed(3)} cm`
  );
}

// ============================================================================
// Group 4: MIL Turret Click Accuracy
// ============================================================================
console.log('\n=== 4. MIL Turret Click Accuracy (.338 LM Bolt Rifle) ===');
{
  const settings: BallisticsSettings = {
    ...createDefaultBallisticsSettings(),
    deterministicZeroDispersion: true,
    simplifiedNoWind: true,
  };
  const bolt = new BaseWeapon(WEAPON_PRESETS[1], settings);

  const base100 = fireSingleAndMeasure(bolt, 100, settings);
  const base500 = fireSingleAndMeasure(bolt, 500, settings);

  // Dial +10 elevation clicks (+1.0 MIL)
  bolt.dialElevationClicks(10);
  const elev100 = fireSingleAndMeasure(bolt, 100, settings);
  const elev500 = fireSingleAndMeasure(bolt, 500, settings);

  const deltaY100Cm = elev100.impact.offsetFromPoaCm.y - base100.impact.offsetFromPoaCm.y;
  const deltaY500Cm = elev500.impact.offsetFromPoaCm.y - base500.impact.offsetFromPoaCm.y;

  assert(
    Math.abs(deltaY100Cm - 10.0) <= 0.15,
    '+10 elev clicks (+1.0 MIL) shifts 100 m POI by +10.0 cm ± 0.15 cm',
    `ΔY@100m = ${deltaY100Cm >= 0 ? '+' : ''}${deltaY100Cm.toFixed(3)} cm`
  );
  assert(
    Math.abs(deltaY500Cm - 50.0) <= 0.5,
    '+10 elev clicks (+1.0 MIL) shifts 500 m POI by +50.0 cm ± 0.5 cm',
    `ΔY@500m = ${deltaY500Cm >= 0 ? '+' : ''}${deltaY500Cm.toFixed(3)} cm`
  );

  // Dial -5 windage clicks (-0.5 MIL)
  bolt.dialWindageClicks(-5);
  const wind500 = fireSingleAndMeasure(bolt, 500, settings);
  const deltaX500Cm = wind500.impact.offsetFromPoaCm.x - base500.impact.offsetFromPoaCm.x;

  assert(
    Math.abs(deltaX500Cm - -25.0) <= 0.4,
    '-5 windage clicks (-0.5 MIL) shifts 500 m POI by -25.0 cm ± 0.4 cm',
    `ΔX@500m = ${deltaX500Cm >= 0 ? '+' : ''}${deltaX500Cm.toFixed(3)} cm`
  );

  // Verify DOPE table matches live ProjectileSystem at 500 m
  const dope = calculateDopeTable(bolt, settings, [100, 500]);
  const dope500 = dope.find((d) => d.distanceMeters === 500)!;
  const dopeMatchErrCm = Math.hypot(
    dope500.dropCm - wind500.impact.offsetFromPoaCm.y,
    dope500.windDriftCm - wind500.impact.offsetFromPoaCm.x
  );
  assert(
    dopeMatchErrCm < 0.01,
    'DopeCalculator matches ProjectileSystem at 500 m (shared 240 Hz RK2)',
    `diff=${dopeMatchErrCm.toFixed(6)} cm`
  );
}

// ============================================================================
// Group 5: Offset Sight & Stepped Irons Proof
// ============================================================================
console.log('\n=== 5. Offset Sight & Stepped Irons Proof ===');
{
  const settings: BallisticsSettings = {
    ...createDefaultBallisticsSettings(),
    deterministicZeroDispersion: true,
    simplifiedNoWind: true,
  };

  // 5a. Carbine Offset 45° Red Dot (50 m zero, sight +32 mm right of bore)
  const carbine = new BaseWeapon(WEAPON_PRESETS[0], settings);
  carbine.handleIntent('SWITCH_SIGHT', settings);
  assert(
    carbine.activeSight.profile.id === 'optic-offset-red-dot',
    'Switched Carbine to Offset 45° Red Dot'
  );

  const hit50 = fireSingleAndMeasure(carbine, 50, settings);
  const err50Mm = Math.hypot(hit50.impact.impactPoint.x, hit50.impact.impactPoint.y) * 1000;
  assert(
    err50Mm <= 0.2,
    'Offset Red Dot hits within ±0.2 mm of (0, 0) at 50 m',
    `err=${err50Mm.toFixed(4)} mm`
  );

  const hit150 = fireSingleAndMeasure(carbine, 150, settings);
  const x150Cm = hit150.impact.offsetFromPoaCm.x;
  assert(
    x150Cm > 5.5 && x150Cm < 7.5,
    'Offset Red Dot crosses to right of LOS at 150 m (approx. +6.4 cm)',
    `150 m ΔX = +${x150Cm.toFixed(3)} cm, ΔY = ${hit150.impact.offsetFromPoaCm.y.toFixed(3)} cm`
  );

  // 5b. Bolt Rifle Tangent Irons stepped to 300 m
  const bolt = new BaseWeapon(WEAPON_PRESETS[1], settings);
  bolt.handleIntent('SWITCH_SIGHT', settings);
  assert(
    bolt.activeSight.profile.id === 'optic-tangent-irons',
    'Switched Bolt Rifle to Tangent Irons'
  );
  // [100, 200, 300, 400, 500] -> index 2 = 300 m
  bolt.setSteppedDistance(2, settings);
  const hit300 = fireSingleAndMeasure(bolt, 300, settings);
  const err300Mm = Math.hypot(hit300.impact.impactPoint.x, hit300.impact.impactPoint.y) * 1000;
  assert(
    err300Mm <= 0.5,
    'Tangent Irons stepped to 300 m hits within ±0.5 mm of (0, 0)',
    `err=${err300Mm.toFixed(4)} mm`
  );
}

// ============================================================================
// Group 6: Natural Suppressor POI Shift & Modifier Caching
// ============================================================================
console.log('\n=== 6. Natural Suppressor POI Shift & Modifier Caching ===');
{
  const settings: BallisticsSettings = {
    ...createDefaultBallisticsSettings(),
    deterministicZeroDispersion: true,
    simplifiedNoWind: true,
  };
  const carbine = new BaseWeapon(WEAPON_PRESETS[0], settings);

  const revBefore10 = carbine.modifierCacheRevision;
  let baselineVel = 0;
  for (let i = 0; i < 10; i++) {
    const r = fireSingleAndMeasure(carbine, 100, settings);
    baselineVel = r.muzzleVelMs;
  }
  assert(
    carbine.modifierCacheRevision === revBefore10,
    'Firing 10 rounds leaves modifierCacheRevision unchanged',
    `rev=${carbine.modifierCacheRevision}`
  );

  carbine.setMuzzleAttachment(MUZZLE_SUPPRESSOR);
  assert(
    carbine.modifierCacheRevision === revBefore10 + 1,
    'Attaching suppressor increments modifierCacheRevision by 1',
    `rev=${carbine.modifierCacheRevision}`
  );

  const suppHit = fireSingleAndMeasure(carbine, 100, settings);
  const velGain = suppHit.muzzleVelMs - baselineVel;
  assert(
    Math.abs(velGain - 12.0) < 1e-6,
    'Suppressor increases muzzle velocity by +12.0 m/s',
    `base=${baselineVel.toFixed(2)} m/s -> supp=${suppHit.muzzleVelMs.toFixed(2)} m/s (+${velGain.toFixed(2)} m/s)`
  );

  const poiShiftCm = Math.hypot(
    suppHit.impact.offsetFromPoaCm.x,
    suppHit.impact.offsetFromPoaCm.y
  );
  assert(
    poiShiftCm > 3.0,
    'Suppressor produces natural POI shift off (0, 0) at 100 m without silent re-zeroing',
    `ΔX=${suppHit.impact.offsetFromPoaCm.x >= 0 ? '+' : ''}${suppHit.impact.offsetFromPoaCm.x.toFixed(3)} cm, ΔY=${suppHit.impact.offsetFromPoaCm.y >= 0 ? '+' : ''}${suppHit.impact.offsetFromPoaCm.y.toFixed(3)} cm`
  );

  // Bonus check: explicit Arsenal re-zero restores (0, 0) within 0.2 mm
  carbine.zeroActiveOpticToCurrentLoadout(settings);
  const rezeroHit = fireSingleAndMeasure(carbine, 100, settings);
  const rezeroErrMm = Math.hypot(rezeroHit.impact.impactPoint.x, rezeroHit.impact.impactPoint.y) * 1000;
  assert(
    rezeroErrMm <= 0.2,
    'Explicit Arsenal re-zero with suppressor restores (0, 0) within ±0.2 mm at 100 m',
    `err=${rezeroErrMm.toFixed(4)} mm`
  );

  // Detach suppressor back to None -> natural reverse shift
  carbine.setMuzzleAttachment(MUZZLE_NONE);
  assert(
    carbine.modifierCacheRevision === revBefore10 + 2,
    'Detaching suppressor increments modifierCacheRevision again'
  );
}

// ============================================================================
// Group 7: Seeded PRNG, Simplified Ballistics & Derived KE
// ============================================================================
console.log('\n=== 7. Seeded PRNG, Simplified Ballistics & Derived KE ===');
{
  // 7a. Identical dispersionSeed reproduces identical 10-round coordinates
  const runTenRounds = (seed: number): ImpactTelemetry[] => {
    const s: BallisticsSettings = {
      ...createDefaultBallisticsSettings(),
      deterministicZeroDispersion: false,
      dispersionSeed: seed,
      simplifiedNoWind: true,
    };
    const w = new BaseWeapon(WEAPON_PRESETS[0], s);
    const results: ImpactTelemetry[] = [];
    for (let i = 0; i < 10; i++) {
      results.push(fireSingleAndMeasure(w, 100, s).impact);
    }
    return results;
  };

  const runA = runTenRounds(424242);
  const runB = runTenRounds(424242);
  let maxDiff = 0;
  for (let i = 0; i < 10; i++) {
    const d = Math.hypot(
      runA[i].impactPoint.x - runB[i].impactPoint.x,
      runA[i].impactPoint.y - runB[i].impactPoint.y
    );
    if (d > maxDiff) maxDiff = d;
  }
  assert(
    maxDiff === 0 && runA.some((imp) => Math.abs(imp.impactPoint.x) > 1e-4),
    'Identical dispersionSeed reproduces identical 10-round impact coordinates',
    `maxDiff=${maxDiff} m, shot1=(${runA[0].offsetFromPoaCm.x.toFixed(3)}, ${runA[0].offsetFromPoaCm.y.toFixed(3)}) cm`
  );

  // 7b. simplifiedNoWind = true yields strictly 0.000 cm lateral drift under 10 m/s crosswind
  const windSettings: BallisticsSettings = {
    ...createDefaultBallisticsSettings(),
    deterministicZeroDispersion: true,
    simplifiedNoWind: false,
    windVectorMs: { x: 10, y: 0, z: 0 },
  };
  const noWindSettings: BallisticsSettings = {
    ...windSettings,
    simplifiedNoWind: true,
  };
  const boltWind = new BaseWeapon(WEAPON_PRESETS[1], windSettings);
  const withWind500 = fireSingleAndMeasure(boltWind, 500, windSettings);
  const withSimplified500 = fireSingleAndMeasure(boltWind, 500, noWindSettings);

  assert(
    Math.abs(withSimplified500.impact.offsetFromPoaCm.x) < 1e-9 &&
      withWind500.impact.offsetFromPoaCm.x > 10.0,
    'simplifiedNoWind=true yields strictly 0.000 cm lateral drift under 10 m/s crosswind',
    `wind=10m/s -> +${withWind500.impact.offsetFromPoaCm.x.toFixed(3)} cm; simplifiedNoWind -> ${withSimplified500.impact.offsetFromPoaCm.x.toFixed(6)} cm`
  );

  // 7c. Derived KE matches 0.5 * m * v^2 within 1e-6 J at launch & impact
  const expectedMuzzleKe =
    0.5 * withWind500.massKg * withWind500.muzzleVelMs * withWind500.muzzleVelMs;
  const expectedImpactKe =
    0.5 *
    withWind500.massKg *
    withWind500.impact.impactVelocityMs *
    withWind500.impact.impactVelocityMs;
  const muzzleKeErr = Math.abs(withWind500.muzzleKeJ - expectedMuzzleKe);
  const impactKeErr = Math.abs(withWind500.impact.impactKineticEnergyJ - expectedImpactKe);

  assert(
    muzzleKeErr < 1e-6 && impactKeErr < 1e-6,
    'Launch and impact KE match 0.5 * m * v^2 within 1e-6 J',
    `muzzle=${withWind500.muzzleKeJ.toFixed(2)} J (err=${muzzleKeErr.toExponential(2)}), impact@500m=${withWind500.impact.impactKineticEnergyJ.toFixed(2)} J (err=${impactKeErr.toExponential(2)})`
  );
}

// ============================================================================
// Summary
// ============================================================================
console.log(`\n============================================================`);
console.log(`VERIFICATION SUMMARY: ${passedAssertions} passed, ${failedAssertions} failed`);
console.log(`============================================================\n`);

if (failedAssertions > 0) {
  throw new Error(`Verification failed: ${failedAssertions} assertion(s) failed`);
}
