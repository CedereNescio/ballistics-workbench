// Main application entrypoint connecting pure simulation (src/sim),
// procedural Three.js visuals (src/render), and responsive UI (src/ui).

import './styles.css';
import { BaseWeapon } from './sim/BaseWeapon.ts';
import { ProjectileSystem } from './sim/ProjectileSystem.ts';
import { calculateDopeTable, DEFAULT_DOPE_DISTANCES_M } from './sim/DopeCalculator.ts';
import { computeGroupStats } from './sim/math.ts';
import {
  MUZZLE_DEVICES,
  MUZZLE_NONE,
  WEAPON_PRESETS,
  createDefaultBallisticsSettings,
} from './sim/presets.ts';
import { BallisticsSettings, DopeEntry, FireEventResult, GroupStats } from './sim/types.ts';
import { CameraMode, OpticViewport } from './render/OpticViewport.ts';
import { ReticleOverlay } from './render/ReticleOverlay.ts';
import { WorkbenchUI } from './ui/WorkbenchUI.ts';

const mountEl = document.getElementById('app');
if (!mountEl) {
  throw new Error('Missing #app container');
}

const ballisticsSettings: BallisticsSettings = createDefaultBallisticsSettings();
const projectileSystem = new ProjectileSystem();

let weapon = new BaseWeapon(WEAPON_PRESETS[0], ballisticsSettings);
let targetDistanceM = 100;
let timeScale = 1.0;
let followAutoSlowMo = true;
let groupStats: GroupStats | null = null;
let cachedDopeTable: DopeEntry[] = [];
let cachedTargetDope: DopeEntry | null = null;
let dopeDirty = true;

function markDopeDirty(): void {
  dopeDirty = true;
}

function refreshDopeIfNeeded(): void {
  if (!dopeDirty) return;
  dopeDirty = false;
  cachedDopeTable = calculateDopeTable(weapon, ballisticsSettings, DEFAULT_DOPE_DISTANCES_M);
  const atTarget = calculateDopeTable(weapon, ballisticsSettings, [targetDistanceM]);
  cachedTargetDope = atTarget.length > 0 ? atTarget[0] : null;
}

function handleFireResult(res: FireEventResult | null): void {
  if (!res) return;
  projectileSystem.spawn(res.projectiles);
  ui.pushRecoil(res.recoil);
}

const ui = new WorkbenchUI(mountEl, weapon, ballisticsSettings, {
  onSelectPreset(presetId) {
    const preset = WEAPON_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    const prevManual = weapon.simSettings.manualWeaponManipulation;
    weapon = new BaseWeapon(preset, ballisticsSettings, {
      manualWeaponManipulation: prevManual,
    });
    projectileSystem.clear();
    viewport.clearVisualImpactsAndArcs();
    groupStats = null;
    ui.syncWeaponControls(weapon);
    markDopeDirty();
  },

  onIntent(intent) {
    const res = weapon.handleIntent(intent, ballisticsSettings);
    handleFireResult(res);
    if (intent === 'SWITCH_SIGHT') {
      ui.syncWeaponControls(weapon);
      markDopeDirty();
    }
  },

  onFireTenRoundGroup() {
    projectileSystem.clear();
    viewport.clearVisualImpactsAndArcs();
    const groupImpacts = [];
    const savedManual = weapon.simSettings.manualWeaponManipulation;
    weapon.simSettings.manualWeaponManipulation = false;

    for (let i = 0; i < 10; i++) {
      if (!weapon.getActiveChamber().chambered) {
        weapon.handleIntent('RELOAD', ballisticsSettings);
        for (let t = 0; t < 500; t++) weapon.update(0.01, ballisticsSettings);
      }
      const res = weapon.handleIntent('PRIMARY_PRESSED', ballisticsSettings);
      weapon.handleIntent('PRIMARY_RELEASED', ballisticsSettings);
      if (res) {
        projectileSystem.spawn(res.projectiles);
        ui.pushRecoil(res.recoil);
        const imps = projectileSystem.flushAll(targetDistanceM, ballisticsSettings);
        for (const imp of imps) {
          if (imp.hitSurface === 'CALIBRATION_BOARD') {
            groupImpacts.push(imp);
          }
        }
      }
      // Advance weapon cycling between shots
      for (let t = 0; t < 150; t++) weapon.update(0.01, ballisticsSettings);
    }

    weapon.simSettings.manualWeaponManipulation = savedManual;
    groupStats = computeGroupStats(groupImpacts, targetDistanceM);
  },

  onClearImpacts() {
    projectileSystem.clear();
    viewport.clearVisualImpactsAndArcs();
    groupStats = null;
  },

  onDialElevation(deltaClicks) {
    weapon.dialElevationClicks(deltaClicks);
    markDopeDirty();
  },

  onDialWindage(deltaClicks) {
    weapon.dialWindageClicks(deltaClicks);
    markDopeDirty();
  },

  onReturnToZero() {
    weapon.returnToZero();
    markDopeDirty();
  },

  onSelectSteppedDistance(stepIndex) {
    weapon.setSteppedDistance(stepIndex, ballisticsSettings);
    markDopeDirty();
  },

  onZeroArsenal() {
    weapon.zeroActiveOpticToCurrentLoadout(ballisticsSettings);
    markDopeDirty();
  },

  onZoomChanged(zoom) {
    weapon.setZoom(zoom);
  },

  onTargetDistanceChanged(distanceM) {
    targetDistanceM = distanceM;
    projectileSystem.clear();
    viewport.clearVisualImpactsAndArcs();
    groupStats = null;
    markDopeDirty();
  },

  onBarrelLengthChanged(lengthMm) {
    weapon.setBarrelLengthOverrideMm(lengthMm);
    markDopeDirty();
  },

  onMuzzleDeviceChanged(deviceId) {
    const dev = MUZZLE_DEVICES.find((m) => m.id === deviceId) ?? MUZZLE_NONE;
    weapon.setMuzzleAttachment(dev);
    markDopeDirty();
  },

  onSubsonicChanged(enabled) {
    ballisticsSettings.subsonicOverrideMs = enabled ? 315 : null;
    markDopeDirty();
  },

  onManualManipulationChanged(enabled) {
    weapon.simSettings.manualWeaponManipulation = enabled;
  },

  onSimplifiedNoWindChanged(enabled) {
    ballisticsSettings.simplifiedNoWind = enabled;
    markDopeDirty();
  },

  onWindChanged(speedMs, azimuthDeg) {
    const rad = (azimuthDeg * Math.PI) / 180;
    // 90 deg = full crosswind +X (left-to-right), 0 deg = tailwind -Z, 180 deg = headwind +Z
    ballisticsSettings.windVectorMs = {
      x: Math.sin(rad) * speedMs,
      y: 0,
      z: -Math.cos(rad) * speedMs,
    };
    markDopeDirty();
  },

  onDeterministicChanged(enabled) {
    ballisticsSettings.deterministicZeroDispersion = enabled;
  },

  onSeedChanged(seed) {
    ballisticsSettings.dispersionSeed = seed;
    weapon.resetSeed(seed);
  },

  onTimeScaleChanged(scale) {
    timeScale = scale;
  },

  onLasersChanged(visible) {
    viewport.setLasersVisible(visible);
  },

  onCameraModeChanged(mode: CameraMode) {
    viewport.setCameraMode(mode);
    reticle.setVisible(mode === 'OPTIC_LOS');
  },

  onTargetCamZoomChanged(zoom: number) {
    viewport.setTargetCamZoom(zoom);
  },

  onFollowAutoSlowMoChanged(enabled: boolean) {
    followAutoSlowMo = enabled;
  },
});

const viewport = new OpticViewport(ui.canvasHost);
const reticle = new ReticleOverlay(ui.canvasHost);

viewport.setLasersVisible(ui.guiState.showLasers);
viewport.setCameraMode(ui.guiState.cameraMode);
viewport.setTargetCamZoom(ui.guiState.targetCamZoom);
reticle.setVisible(ui.guiState.cameraMode === 'OPTIC_LOS');

// Resize & orientationchange handling (iOS Safari + Desktop)
const handleViewportResize = () => {
  viewport.resize();
  const vFovRad = viewport.computeOpticVerticalFovRad(weapon);
  reticle.update(weapon, vFovRad, true);
};

window.addEventListener('resize', handleViewportResize);
window.addEventListener('orientationchange', () => {
  // iOS Safari updates visualViewport / clientHeight slightly after orientationchange
  setTimeout(handleViewportResize, 120);
});

const resizeObserver = new ResizeObserver(() => handleViewportResize());
resizeObserver.observe(ui.canvasHost);

// Main animation loop
let lastFrameMs = performance.now();

function frame(nowMs: number): void {
  requestAnimationFrame(frame);

  const rawDt = Math.min(0.05, Math.max(0, (nowMs - lastFrameMs) / 1000));
  lastFrameMs = nowMs;

  // Follow Auto Slow-Mo: drop effective playback to 0.25x while a followed bullet is in flight
  const inFlightFollowSlowMo =
    viewport.activeCameraMode === 'FOLLOW_BULLET' &&
    followAutoSlowMo &&
    projectileSystem.activeProjectiles.length > 0;
  const effectiveTimeScale = inFlightFollowSlowMo
    ? Math.min(timeScale, 0.25)
    : timeScale;
  const simDt = rawDt * effectiveTimeScale;

  // 1. Step weapon & capture any full-auto cyclic shots
  const autoShots = weapon.update(simDt, ballisticsSettings);
  for (const shot of autoShots) {
    handleFireResult(shot);
  }

  // 2. Step 240 Hz RK2 projectiles
  projectileSystem.update(simDt, targetDistanceM, ballisticsSettings);

  // 3. Recompute DOPE table only when parameters change
  refreshDopeIfNeeded();

  // 4. Render 3D viewport & calibrated SVG FFP MIL reticle
  viewport.render(
    rawDt,
    weapon,
    projectileSystem,
    targetDistanceM,
    ballisticsSettings,
    cachedTargetDope
  );
  const vFovRad = viewport.computeOpticVerticalFovRad(weapon);
  reticle.update(weapon, vFovRad);

  // 5. Update telemetry HUD & Follow Bullet readout
  const impacts = projectileSystem.impacts;
  const lastImpact = impacts.length > 0 ? impacts[impacts.length - 1] : null;
  ui.updateTelemetry(rawDt, weapon, cachedDopeTable, targetDistanceM, lastImpact, groupStats);
  ui.updateFollowHud(viewport.followTelemetry);
}

requestAnimationFrame(frame);
