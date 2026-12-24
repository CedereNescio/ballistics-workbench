// Responsive Desktop + Mobile Safari HUD, lil-gui controls, turret clickers,
// DOPE table, 3 recoil bars, milestone log, and 10-round group stats.

import GUI from 'lil-gui';
import { BaseWeapon } from '../sim/BaseWeapon.ts';
import {
  BallisticsSettings,
  CLICK_MIL,
  DopeEntry,
  GenericInputIntent,
  GroupStats,
  ImpactTelemetry,
  RecoilOutput,
} from '../sim/types.ts';
import { MUZZLE_DEVICES, WEAPON_PRESETS } from '../sim/presets.ts';
import { CameraMode, FollowBulletTelemetry } from '../render/OpticViewport.ts';

const CAMERA_MODE_ORDER: readonly CameraMode[] = [
  'OPTIC_LOS',
  'BENCH_3_4',
  'TARGET_CAM',
  'FOLLOW_BULLET',
];

const CAMERA_MODE_LABELS: Record<CameraMode, string> = {
  OPTIC_LOS: 'Optic LOS',
  BENCH_3_4: 'Bench 3/4',
  TARGET_CAM: 'Target Cam',
  FOLLOW_BULLET: 'Follow Bullet',
};

export interface WorkbenchCallbacks {
  onSelectPreset: (presetId: string) => void;
  onIntent: (intent: GenericInputIntent) => void;
  onFireTenRoundGroup: () => void;
  onClearImpacts: () => void;
  onDialElevation: (deltaClicks: number) => void;
  onDialWindage: (deltaClicks: number) => void;
  onReturnToZero: () => void;
  onSelectSteppedDistance: (stepIndex: number) => void;
  onZeroArsenal: () => void;
  onZoomChanged: (zoom: number) => void;
  onTargetDistanceChanged: (distanceM: number) => void;
  onBarrelLengthChanged: (lengthMm: number) => void;
  onMuzzleDeviceChanged: (deviceId: string) => void;
  onSubsonicChanged: (enabled: boolean) => void;
  onManualManipulationChanged: (enabled: boolean) => void;
  onSimplifiedNoWindChanged: (enabled: boolean) => void;
  onWindChanged: (speedMs: number, azimuthDeg: number) => void;
  onDeterministicChanged: (enabled: boolean) => void;
  onSeedChanged: (seed: number) => void;
  onTimeScaleChanged: (scale: number) => void;
  onLasersChanged: (visible: boolean) => void;
  onCameraModeChanged: (mode: CameraMode) => void;
  onTargetCamZoomChanged: (zoom: number) => void;
  onFollowAutoSlowMoChanged: (enabled: boolean) => void;
}

export interface GuiState {
  presetId: string;
  zoom: number;
  targetDistanceM: number;
  barrelLengthMm: number;
  muzzleDeviceId: string;
  subsonic: boolean;
  manualManipulation: boolean;
  simplifiedNoWind: boolean;
  windSpeedMs: number;
  windAzimuthDeg: number;
  deterministicMode: boolean;
  dispersionSeed: number;
  timeScale: number;
  showLasers: boolean;
  cameraMode: CameraMode;
  targetCamZoom: number;
  followAutoSlowMo: boolean;
}

export class WorkbenchUI {
  readonly canvasHost: HTMLDivElement;
  readonly gui: GUI;
  readonly guiState: GuiState;

  private readonly callbacks: WorkbenchCallbacks;
  private readonly actionStatePill: HTMLSpanElement;
  private readonly chamberMagPill: HTMLSpanElement;
  private readonly revPill: HTMLSpanElement;
  private readonly fireModePill: HTMLSpanElement;

  private readonly climbBar: HTMLDivElement;
  private readonly horizBar: HTMLDivElement;
  private readonly shakeBar: HTMLDivElement;
  private recoilDisplay = { climb: 0, horiz: 0, shake: 0 };

  private readonly dopePanel: HTMLDivElement;
  private readonly dopeTbody: HTMLTableSectionElement;
  private readonly impactSummaryEl: HTMLDivElement;
  private readonly logPanel: HTMLDivElement;
  private readonly logListEl: HTMLDivElement;
  private readonly followHudEl: HTMLDivElement;
  private readonly turretGroupEl: HTMLDivElement;
  private readonly cameraCycleBtn: HTMLButtonElement;

  private readonly settingsToggleBtn: HTMLButtonElement;
  private readonly dopeToggleBtn: HTMLButtonElement;
  private readonly logToggleBtn: HTMLButtonElement;

  private zoomController!: ReturnType<GUI['add']>;
  private barrelController!: ReturnType<GUI['add']>;
  private cameraModeController!: ReturnType<GUI['add']>;
  private lastLogLength = -1;
  private lastSightKey = '';

  constructor(
    mountEl: HTMLElement,
    initialWeapon: BaseWeapon,
    initialSettings: BallisticsSettings,
    callbacks: WorkbenchCallbacks
  ) {
    this.callbacks = callbacks;
    const isMobile = window.innerWidth < 768;

    const shell = document.createElement('div');
    shell.className = 'workbench-shell';
    mountEl.appendChild(shell);

    // 1. Top Telemetry Bar
    const telemetry = document.createElement('div');
    telemetry.className = 'telemetry-bar';
    shell.appendChild(telemetry);

    this.actionStatePill = this.makePill(telemetry, 'ACTION', 'FORWARD');
    this.chamberMagPill = this.makePill(telemetry, 'AMMO', '1+30');
    this.fireModePill = this.makePill(telemetry, 'MODE', 'SEMI');
    this.revPill = this.makePill(telemetry, 'MOD REV', '1');

    // 3 Recoil Meters
    const recoilWrap = document.createElement('div');
    recoilWrap.className = 'recoil-meters';
    this.climbBar = this.makeMeter(recoilWrap, 'Climb', 'climb');
    this.horizBar = this.makeMeter(recoilWrap, 'Horiz', 'horiz');
    this.shakeBar = this.makeMeter(recoilWrap, 'Shake', 'shake');
    telemetry.appendChild(recoilWrap);

    // Drawer toggle buttons (especially useful on < 768px)
    const toggles = document.createElement('div');
    toggles.className = 'drawer-toggles';
    this.settingsToggleBtn = this.makeButton('Settings', 'wb-btn', () => {
      if (this.gui._closed) {
        this.gui.open();
      } else {
        this.gui.close();
      }
      this.syncDrawerButtons();
    });
    this.dopeToggleBtn = this.makeButton('DOPE', 'wb-btn', () => {
      this.dopePanel.classList.toggle('hidden-panel');
      this.syncDrawerButtons();
    });
    this.logToggleBtn = this.makeButton('Log', 'wb-btn', () => {
      this.logPanel.classList.toggle('hidden-panel');
      this.syncDrawerButtons();
    });
    toggles.append(this.settingsToggleBtn, this.dopeToggleBtn, this.logToggleBtn);
    telemetry.appendChild(toggles);

    // 2. Main Viewport Stage
    const stage = document.createElement('div');
    stage.className = 'viewport-stage';
    shell.appendChild(stage);

    this.canvasHost = document.createElement('div');
    this.canvasHost.className = 'viewport-canvas-host';
    stage.appendChild(this.canvasHost);

    // DOPE + Impact + Group Panel
    this.dopePanel = document.createElement('div');
    this.dopePanel.className = 'hud-panel dope-panel';
    if (isMobile) this.dopePanel.classList.add('hidden-panel');
    this.dopePanel.innerHTML = `
      <div class="hud-panel-header"><span>DOPE Table &amp; Telemetry</span></div>
      <div class="dope-scroll">
        <table class="dope-table">
          <thead>
            <tr>
              <th>Dist</th><th>ToF</th><th>Drop(cm/M)</th><th>Wind(cm)</th><th>E/W clk</th><th>Vel</th><th>KE(J)</th>
            </tr>
          </thead>
          <tbody></tbody>
        </table>
      </div>
      <div class="impact-summary">No impacts yet.</div>
    `;
    stage.appendChild(this.dopePanel);
    this.dopeTbody = this.dopePanel.querySelector('tbody')!;
    this.impactSummaryEl = this.dopePanel.querySelector('.impact-summary')!;

    // Event Log Panel
    this.logPanel = document.createElement('div');
    this.logPanel.className = 'hud-panel log-panel';
    if (isMobile) this.logPanel.classList.add('hidden-panel');
    this.logPanel.innerHTML = `
      <div class="hud-panel-header"><span>Milestone &amp; Event Log</span></div>
      <div class="log-list"></div>
    `;
    stage.appendChild(this.logPanel);
    this.logListEl = this.logPanel.querySelector('.log-list')!;

    // Follow Bullet live telemetry overlay (hidden unless Follow Bullet is active)
    this.followHudEl = document.createElement('div');
    this.followHudEl.className = 'follow-hud hidden-panel';
    stage.appendChild(this.followHudEl);

    // lil-gui Host
    const guiHost = document.createElement('div');
    guiHost.className = 'gui-host';
    stage.appendChild(guiHost);

    this.guiState = {
      presetId: initialWeapon.profile.id,
      zoom: initialWeapon.activeSight.currentZoom,
      targetDistanceM: 100,
      barrelLengthMm: initialWeapon.barrelLengthMm,
      muzzleDeviceId: initialWeapon.currentMuzzleDevice.id,
      subsonic: initialSettings.subsonicOverrideMs !== null,
      manualManipulation: initialWeapon.simSettings.manualWeaponManipulation,
      simplifiedNoWind: initialSettings.simplifiedNoWind,
      windSpeedMs: 0,
      windAzimuthDeg: 90,
      deterministicMode: initialSettings.deterministicZeroDispersion,
      dispersionSeed: initialSettings.dispersionSeed,
      timeScale: 1.0,
      showLasers: true,
      cameraMode: 'OPTIC_LOS',
      targetCamZoom: 1.0,
      followAutoSlowMo: true,
    };

    this.gui = new GUI({ container: guiHost, title: 'Workbench Controls', width: 256 });
    this.buildGui(initialWeapon);
    if (isMobile) {
      this.gui.close();
    }

    // 3. Bottom Control Dock (Action Bar + Turret & Zeroing Panel)
    const dock = document.createElement('div');
    dock.className = 'control-dock';
    shell.appendChild(dock);

    const actionGroup = document.createElement('div');
    actionGroup.className = 'action-group';
    dock.appendChild(actionGroup);

    // Fire (Hold) bound to Pointer Events
    const fireBtn = document.createElement('button');
    fireBtn.type = 'button';
    fireBtn.textContent = 'Fire (Hold)';
    fireBtn.className = 'wb-btn primary-fire';
    this.bindHoldPointerEvents(
      fireBtn,
      () => this.callbacks.onIntent('PRIMARY_PRESSED'),
      () => this.callbacks.onIntent('PRIMARY_RELEASED')
    );
    actionGroup.appendChild(fireBtn);

    // Quick-cycle Camera Mode button on HUD / mobile thumb bar
    this.cameraCycleBtn = this.makePointerClickBtn(
      `Cam: ${CAMERA_MODE_LABELS[this.guiState.cameraMode]}`,
      'wb-btn accent-btn',
      () => this.cycleCameraMode()
    );
    actionGroup.appendChild(this.cameraCycleBtn);

    actionGroup.appendChild(
      this.makePointerClickBtn('Manipulate / Cycle', 'wb-btn', () =>
        this.callbacks.onIntent('MANIPULATE')
      )
    );
    actionGroup.appendChild(
      this.makePointerClickBtn('Reload', 'wb-btn', () =>
        this.callbacks.onIntent('RELOAD')
      )
    );
    actionGroup.appendChild(
      this.makePointerClickBtn('Fire Mode', 'wb-btn', () =>
        this.callbacks.onIntent('TOGGLE_FIRE_MODE')
      )
    );
    actionGroup.appendChild(
      this.makePointerClickBtn('Switch Sight', 'wb-btn accent-btn', () =>
        this.callbacks.onIntent('SWITCH_SIGHT')
      )
    );
    actionGroup.appendChild(
      this.makePointerClickBtn('Holster', 'wb-btn', () =>
        this.callbacks.onIntent('INTERRUPT_HOLSTER')
      )
    );
    actionGroup.appendChild(
      this.makePointerClickBtn('Equip', 'wb-btn', () =>
        this.callbacks.onIntent('EQUIP')
      )
    );
    actionGroup.appendChild(
      this.makePointerClickBtn('10-Rd Group', 'wb-btn accent-btn', () =>
        this.callbacks.onFireTenRoundGroup()
      )
    );
    actionGroup.appendChild(
      this.makePointerClickBtn('Clear', 'wb-btn', () =>
        this.callbacks.onClearImpacts()
      )
    );

    this.turretGroupEl = document.createElement('div');
    this.turretGroupEl.className = 'turret-group';
    dock.appendChild(this.turretGroupEl);

    this.rebuildTurretControls(initialWeapon);
    this.syncDrawerButtons();
  }

  private buildGui(weapon: BaseWeapon): void {
    const presetOptions: Record<string, string> = {};
    for (const p of WEAPON_PRESETS) {
      presetOptions[p.profile.displayName] = p.id;
    }
    this.gui
      .add(this.guiState, 'presetId', presetOptions)
      .name('Weapon Preset')
      .onChange((val: string) => this.callbacks.onSelectPreset(val));

    const sight = weapon.activeSight.profile;
    this.zoomController = this.gui
      .add(this.guiState, 'zoom', sight.minZoom, Math.max(sight.minZoom + 0.01, sight.maxZoom), 0.1)
      .name('Optic Zoom')
      .onChange((val: number) => this.callbacks.onZoomChanged(val));

    this.gui
      .add(this.guiState, 'targetDistanceM', 10, 2000, 10)
      .name('Target Dist (m)')
      .onChange((val: number) => this.callbacks.onTargetDistanceChanged(val));

    const preset = WEAPON_PRESETS.find((p) => p.id === weapon.profile.id) ?? WEAPON_PRESETS[0];
    this.barrelController = this.gui
      .add(
        this.guiState,
        'barrelLengthMm',
        preset.barrelLengthRangeMm.min,
        preset.barrelLengthRangeMm.max,
        2
      )
      .name('Barrel Len (mm)')
      .onChange((val: number) => this.callbacks.onBarrelLengthChanged(val));

    const muzzleOpts: Record<string, string> = {};
    for (const m of MUZZLE_DEVICES) {
      muzzleOpts[m.label] = m.id;
    }
    this.gui
      .add(this.guiState, 'muzzleDeviceId', muzzleOpts)
      .name('Muzzle Device')
      .onChange((val: string) => this.callbacks.onMuzzleDeviceChanged(val));

    this.gui
      .add(this.guiState, 'subsonic')
      .name('Subsonic (315 m/s)')
      .onChange((val: boolean) => this.callbacks.onSubsonicChanged(val));

    this.gui
      .add(this.guiState, 'manualManipulation')
      .name('Manual Manipulation')
      .onChange((val: boolean) => this.callbacks.onManualManipulationChanged(val));

    this.gui
      .add(this.guiState, 'simplifiedNoWind')
      .name('Simplified (No Wind)')
      .onChange((val: boolean) => this.callbacks.onSimplifiedNoWindChanged(val));

    this.gui
      .add(this.guiState, 'windSpeedMs', 0, 20, 0.5)
      .name('Wind Speed (m/s)')
      .onChange(() =>
        this.callbacks.onWindChanged(this.guiState.windSpeedMs, this.guiState.windAzimuthDeg)
      );

    this.gui
      .add(this.guiState, 'windAzimuthDeg', 0, 360, 5)
      .name('Wind Azimuth (°)')
      .onChange(() =>
        this.callbacks.onWindChanged(this.guiState.windSpeedMs, this.guiState.windAzimuthDeg)
      );

    this.gui
      .add(this.guiState, 'deterministicMode')
      .name('Deterministic (0 Disp)')
      .onChange((val: boolean) => this.callbacks.onDeterministicChanged(val));

    this.gui
      .add(this.guiState, 'dispersionSeed')
      .name('PRNG Seed')
      .onFinishChange((val: number) => this.callbacks.onSeedChanged(Math.floor(val) || 1));

    this.gui
      .add(this.guiState, 'timeScale', 0.05, 1.0, 0.05)
      .name('Time Scale')
      .onChange((val: number) => this.callbacks.onTimeScaleChanged(val));

    this.gui
      .add(this.guiState, 'showLasers')
      .name('LOS / Bore Lasers')
      .onChange((val: boolean) => this.callbacks.onLasersChanged(val));

    this.cameraModeController = this.gui
      .add(this.guiState, 'cameraMode', {
        'Optic LOS': 'OPTIC_LOS',
        'Bench 3/4': 'BENCH_3_4',
        'Target Cam': 'TARGET_CAM',
        'Follow Bullet': 'FOLLOW_BULLET',
      })
      .name('Camera Mode')
      .onChange((val: CameraMode) => {
        this.syncCameraModeButton(val);
        this.callbacks.onCameraModeChanged(val);
      });

    this.gui
      .add(this.guiState, 'targetCamZoom', 1.0, 4.0, 0.1)
      .name('Target Cam Zoom')
      .onChange((val: number) => this.callbacks.onTargetCamZoomChanged(val));

    this.gui
      .add(this.guiState, 'followAutoSlowMo')
      .name('Follow Auto Slow-Mo')
      .onChange((val: boolean) => this.callbacks.onFollowAutoSlowMoChanged(val));
  }

  private cycleCameraMode(): void {
    const idx = CAMERA_MODE_ORDER.indexOf(this.guiState.cameraMode);
    const next = CAMERA_MODE_ORDER[(idx + 1) % CAMERA_MODE_ORDER.length];
    this.guiState.cameraMode = next;
    this.cameraModeController.updateDisplay();
    this.syncCameraModeButton(next);
    this.callbacks.onCameraModeChanged(next);
  }

  private syncCameraModeButton(mode: CameraMode): void {
    this.cameraCycleBtn.textContent = `Cam: ${CAMERA_MODE_LABELS[mode]}`;
  }

  updateFollowHud(telemetry: FollowBulletTelemetry): void {
    if (this.guiState.cameraMode !== 'FOLLOW_BULLET' || !telemetry.active) {
      this.followHudEl.classList.add('hidden-panel');
      return;
    }
    this.followHudEl.classList.remove('hidden-panel');
    const isImpact = telemetry.phase === 'IMPACT_HOLD';
    this.followHudEl.classList.toggle('impact-phase', isImpact);
    const tag = isImpact
      ? `IMPACT (${telemetry.hitSurface === 'CALIBRATION_BOARD' ? 'BOARD' : 'GROUND'})`
      : 'IN FLIGHT';
    this.followHudEl.innerHTML = `
      <span><strong>${tag}</strong></span>
      <span>Dist ${telemetry.distanceTraveledM.toFixed(1)} m</span>
      <span>Vel ${telemetry.velocityMs.toFixed(1)} m/s</span>
      <span>KE ${telemetry.kineticEnergyJ.toFixed(0)} J</span>
      <span>ToF ${telemetry.timeOfFlightSec.toFixed(3)} s</span>
    `;
  }

  syncWeaponControls(weapon: BaseWeapon): void {
    const sight = weapon.activeSight;
    this.guiState.presetId = weapon.profile.id;
    this.guiState.zoom = sight.currentZoom;
    this.guiState.barrelLengthMm = weapon.barrelLengthMm;
    this.guiState.muzzleDeviceId = weapon.currentMuzzleDevice.id;

    this.zoomController.min(sight.profile.minZoom);
    this.zoomController.max(Math.max(sight.profile.minZoom, sight.profile.maxZoom));
    this.zoomController.updateDisplay();

    const preset = WEAPON_PRESETS.find((p) => p.id === weapon.profile.id) ?? WEAPON_PRESETS[0];
    this.barrelController.min(preset.barrelLengthRangeMm.min);
    this.barrelController.max(preset.barrelLengthRangeMm.max);
    this.barrelController.updateDisplay();

    this.rebuildTurretControls(weapon);
  }

  pushRecoil(recoil: RecoilOutput): void {
    this.recoilDisplay.climb = Math.min(1, Math.abs(recoil.muzzleClimb) / 3.5);
    this.recoilDisplay.horiz = Math.min(1, Math.abs(recoil.horizontalRecoil) / 1.4);
    this.recoilDisplay.shake = Math.min(1, Math.abs(recoil.cameraShake) / 3.0);
  }

  updateTelemetry(
    dt: number,
    weapon: BaseWeapon,
    dopeTable: readonly DopeEntry[],
    targetDistanceM: number,
    lastImpact: ImpactTelemetry | null,
    groupStats: GroupStats | null
  ): void {
    // Decay recoil bars smoothly
    const decay = Math.exp(-6.0 * dt);
    this.recoilDisplay.climb *= decay;
    this.recoilDisplay.horiz *= decay;
    this.recoilDisplay.shake *= decay;
    this.climbBar.style.width = `${(this.recoilDisplay.climb * 100).toFixed(0)}%`;
    this.horizBar.style.width = `${(this.recoilDisplay.horiz * 100).toFixed(0)}%`;
    this.shakeBar.style.width = `${(this.recoilDisplay.shake * 100).toFixed(0)}%`;

    // Action state pill
    const act = weapon.state.actionState;
    this.actionStatePill.className = `stat-pill action-state-${act}`;
    this.actionStatePill.innerHTML = `<span class="label">ACTION</span> ${act}${weapon.state.lockedOpen ? ' (LOCK)' : ''}${!weapon.state.equipped ? ' [HOLSTERED]' : ''}`;

    // Chamber + Reserve count
    const chamb = weapon.getChamberedCount();
    const res = weapon.getReserveInWeaponCount();
    const magTag =
      weapon.profile.feedMechanism === 'DETACHABLE_MAG'
        ? weapon.state.insertedMagazine
          ? `${chamb}+${res}`
          : `${chamb}+NO MAG`
        : weapon.profile.feedMechanism === 'INTERNAL_MAG'
        ? `${chamb}+${res}`
        : `${chamb}/${weapon.profile.chamberCount}`;
    this.chamberMagPill.innerHTML = `<span class="label">AMMO</span> ${magTag}`;

    this.fireModePill.innerHTML = `<span class="label">MODE</span> ${weapon.state.selectedFireMode}`;
    this.revPill.innerHTML = `<span class="label">REV</span> ${weapon.modifierCacheRevision}`;

    // Rebuild turret panel if sight or clicks changed
    const sight = weapon.activeSight;
    const sightKey = `${sight.profile.id}|${sight.elevationClicks}|${sight.windageClicks}|${sight.steppedIndex}|${sight.zeroedDistanceMeters}`;
    if (sightKey !== this.lastSightKey) {
      this.lastSightKey = sightKey;
      this.rebuildTurretControls(weapon);
    }

    // Update DOPE table
    this.renderDopeTable(dopeTable, targetDistanceM);

    // Update last impact & 10-round group stats
    const lines: string[] = [];
    if (lastImpact) {
      lines.push(
        `Last (${lastImpact.distanceMeters.toFixed(0)}m): ΔX ${lastImpact.offsetFromPoaCm.x >= 0 ? '+' : ''}${lastImpact.offsetFromPoaCm.x.toFixed(2)} cm (${lastImpact.offsetFromPoaMil.x.toFixed(2)}M) | ΔY ${lastImpact.offsetFromPoaCm.y >= 0 ? '+' : ''}${lastImpact.offsetFromPoaCm.y.toFixed(2)} cm (${lastImpact.offsetFromPoaMil.y.toFixed(2)}M)`
      );
      lines.push(
        `ToF ${lastImpact.timeOfFlightSec.toFixed(3)}s | Vel ${lastImpact.impactVelocityMs.toFixed(1)} m/s | KE ${lastImpact.impactKineticEnergyJ.toFixed(0)} J`
      );
    } else {
      lines.push('No impacts recorded yet.');
    }

    if (groupStats) {
      lines.push(
        `Group (${groupStats.shotCount} rd @ ${groupStats.distanceMeters.toFixed(0)}m): ES ${groupStats.extremeSpreadMil.toFixed(2)} MIL (${groupStats.extremeSpreadMoa.toFixed(2)} MOA) | MR ${groupStats.meanRadiusCm.toFixed(2)} cm`
      );
    }
    this.impactSummaryEl.innerHTML = lines.join('<br/>');

    // Update event log only when length changes
    if (weapon.eventLog.length !== this.lastLogLength) {
      this.lastLogLength = weapon.eventLog.length;
      const recent = weapon.eventLog.slice(-40);
      this.logListEl.innerHTML = recent
        .map(
          (e) =>
            `<div class="log-entry log-src-${e.source}">[${e.timestampSec.toFixed(2)}s ${e.source}] ${e.message}</div>`
        )
        .join('');
      this.logListEl.scrollTop = this.logListEl.scrollHeight;
    }
  }

  private renderDopeTable(dopeTable: readonly DopeEntry[], targetDistanceM: number): void {
    let html = '';
    for (const row of dopeTable) {
      const isClose = Math.abs(row.distanceMeters - targetDistanceM) < 12.5;
      html += `<tr class="${isClose ? 'active-row' : ''}">
        <td>${row.distanceMeters}m</td>
        <td>${row.timeOfFlightSec.toFixed(2)}s</td>
        <td>${row.dropCm >= 0 ? '+' : ''}${row.dropCm.toFixed(1)} / ${row.dropMil.toFixed(1)}</td>
        <td>${row.windDriftCm >= 0 ? '+' : ''}${row.windDriftCm.toFixed(1)}</td>
        <td>${row.requiredElevationClicks >= 0 ? '+' : ''}${row.requiredElevationClicks}/${row.requiredWindageClicks >= 0 ? '+' : ''}${row.requiredWindageClicks}</td>
        <td>${row.remainingVelocityMs.toFixed(0)}</td>
        <td>${row.remainingKineticEnergyJ.toFixed(0)}</td>
      </tr>`;
    }
    this.dopeTbody.innerHTML = html;
  }

  private rebuildTurretControls(weapon: BaseWeapon): void {
    this.turretGroupEl.innerHTML = '';
    const sight = weapon.activeSight;

    if (sight.profile.zeroingMode === 'ANGULAR_MIL') {
      // Elevation row
      const elevRow = document.createElement('div');
      elevRow.className = 'turret-row';
      elevRow.append(
        this.makePointerClickBtn('E -1.0', 'wb-btn', () => this.callbacks.onDialElevation(-10)),
        this.makePointerClickBtn('E -0.1', 'wb-btn', () => this.callbacks.onDialElevation(-1))
      );
      const elevVal = document.createElement('span');
      elevVal.className = 'turret-readout';
      elevVal.textContent = `E ${sight.elevationClicks >= 0 ? '+' : ''}${(sight.elevationClicks * CLICK_MIL).toFixed(1)}`;
      elevRow.append(
        elevVal,
        this.makePointerClickBtn('E +0.1', 'wb-btn', () => this.callbacks.onDialElevation(1)),
        this.makePointerClickBtn('E +1.0', 'wb-btn', () => this.callbacks.onDialElevation(10))
      );
      this.turretGroupEl.appendChild(elevRow);

      // Windage row
      const windRow = document.createElement('div');
      windRow.className = 'turret-row';
      windRow.append(
        this.makePointerClickBtn('W -1.0', 'wb-btn', () => this.callbacks.onDialWindage(-10)),
        this.makePointerClickBtn('W -0.1', 'wb-btn', () => this.callbacks.onDialWindage(-1))
      );
      const windVal = document.createElement('span');
      windVal.className = 'turret-readout';
      windVal.textContent = `W ${sight.windageClicks >= 0 ? '+' : ''}${(sight.windageClicks * CLICK_MIL).toFixed(1)}`;
      windRow.append(
        windVal,
        this.makePointerClickBtn('W +0.1', 'wb-btn', () => this.callbacks.onDialWindage(1)),
        this.makePointerClickBtn('W +1.0', 'wb-btn', () => this.callbacks.onDialWindage(10))
      );
      this.turretGroupEl.appendChild(windRow);

      this.turretGroupEl.appendChild(
        this.makePointerClickBtn('RTZ', 'wb-btn', () => this.callbacks.onReturnToZero())
      );
    } else if (sight.profile.zeroingMode === 'STEPPED_METERS') {
      const stepRow = document.createElement('div');
      stepRow.className = 'turret-row';
      sight.profile.steppedDistancesMeters.forEach((d, idx) => {
        const cls = idx === sight.steppedIndex ? 'wb-btn toggle-active' : 'wb-btn';
        stepRow.appendChild(
          this.makePointerClickBtn(`${d}m`, cls, () =>
            this.callbacks.onSelectSteppedDistance(idx)
          )
        );
      });
      this.turretGroupEl.appendChild(stepRow);
    } else {
      const fixedLabel = document.createElement('span');
      fixedLabel.className = 'stat-pill';
      fixedLabel.textContent = `FIXED ZERO ${sight.zeroedDistanceMeters} m`;
      this.turretGroupEl.appendChild(fixedLabel);
    }

    // Explicit Arsenal Re-Zero button
    this.turretGroupEl.appendChild(
      this.makePointerClickBtn('Zero to Loadout (Arsenal)', 'wb-btn accent-btn', () =>
        this.callbacks.onZeroArsenal()
      )
    );
  }

  private syncDrawerButtons(): void {
    this.settingsToggleBtn.classList.toggle('toggle-active', !this.gui._closed);
    this.dopeToggleBtn.classList.toggle(
      'toggle-active',
      !this.dopePanel.classList.contains('hidden-panel')
    );
    this.logToggleBtn.classList.toggle(
      'toggle-active',
      !this.logPanel.classList.contains('hidden-panel')
    );
  }

  private makePill(parent: HTMLElement, label: string, value: string): HTMLSpanElement {
    const el = document.createElement('span');
    el.className = 'stat-pill';
    el.innerHTML = `<span class="label">${label}</span> ${value}`;
    parent.appendChild(el);
    return el;
  }

  private makeMeter(parent: HTMLElement, label: string, cls: string): HTMLDivElement {
    const wrap = document.createElement('div');
    wrap.className = 'meter';
    wrap.innerHTML = `<span>${label}</span><div class="meter-track"><div class="meter-fill ${cls}"></div></div>`;
    parent.appendChild(wrap);
    return wrap.querySelector('.meter-fill')!;
  }

  private makeButton(label: string, className: string, onClick: () => void): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.textContent = label;
    btn.addEventListener('click', onClick);
    return btn;
  }

  private makePointerClickBtn(
    label: string,
    className: string,
    onActivate: () => void
  ): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.textContent = label;
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      btn.classList.add('pressed');
      onActivate();
    });
    const clear = () => btn.classList.remove('pressed');
    btn.addEventListener('pointerup', clear);
    btn.addEventListener('pointercancel', clear);
    btn.addEventListener('pointerleave', clear);
    return btn;
  }

  private bindHoldPointerEvents(
    btn: HTMLButtonElement,
    onDown: () => void,
    onUp: () => void
  ): void {
    let activePointerId: number | null = null;
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (activePointerId !== null) return;
      activePointerId = e.pointerId;
      try {
        btn.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if capture unsupported
      }
      btn.classList.add('pressed');
      onDown();
    });

    const release = (e: PointerEvent) => {
      if (activePointerId !== null && e.pointerId !== activePointerId) return;
      if (activePointerId === null) return;
      activePointerId = null;
      btn.classList.remove('pressed');
      onUp();
    };

    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', release);
    btn.addEventListener('pointerleave', release);
  }
}
