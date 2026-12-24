// Three.js Optic LOS, Bench 3/4, Target Cam & Follow Bullet viewport,
// 10 cm / 50 cm calibration board, active projectile tracers, velocity-colored
// trajectory arcs, impact markers, range lane markers, and wind pennants up to 2,000 m.

import * as THREE from 'three';
import { BaseWeapon } from '../sim/BaseWeapon.ts';
import { ActiveProjectile, ProjectileSystem } from '../sim/ProjectileSystem.ts';
import {
  BallisticsSettings,
  DopeEntry,
  ImpactTelemetry,
  TrajectorySample,
  computeKineticEnergyJoules,
} from '../sim/types.ts';
import { SchematicGunView } from './SchematicGunView.ts';

export type CameraMode = 'OPTIC_LOS' | 'BENCH_3_4' | 'TARGET_CAM' | 'FOLLOW_BULLET';

export interface FollowBulletTelemetry {
  readonly active: boolean;
  readonly phase: 'IDLE' | 'TRACKING' | 'IMPACT_HOLD';
  readonly distanceTraveledM: number;
  readonly velocityMs: number;
  readonly kineticEnergyJ: number;
  readonly timeOfFlightSec: number;
  readonly hitSurface: 'CALIBRATION_BOARD' | 'GROUND' | null;
}

const BOARD_SIZE_M = 10.0; // 10 m x 10 m board with exact 10 cm minor / 50 cm major grid
const PENNANT_DISTANCES_M = [50, 250, 500, 1000, 1500, 2000];
const LANE_MARKER_DISTANCES_M = [100, 250, 500, 1000, 1500, 2000];
const IMPACT_HOLD_DURATION_SEC = 1.5;

interface WindPennant {
  group: THREE.Group;
  flagMesh: THREE.Mesh;
  distanceM: number;
}

interface TracerVisual {
  group: THREE.Group;
  head: THREE.Mesh;
  streak: THREE.Mesh;
}

export class OpticViewport {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly opticCamera: THREE.PerspectiveCamera;
  readonly benchCamera: THREE.PerspectiveCamera;
  readonly targetCamera: THREE.PerspectiveCamera;
  readonly followCamera: THREE.PerspectiveCamera;
  readonly gunView = new SchematicGunView();

  private readonly container: HTMLElement;
  private cameraMode: CameraMode = 'OPTIC_LOS';
  private targetCamZoom = 1.0;
  private targetOrbitOffset = { x: 0, y: 0 };

  private readonly boardGroup = new THREE.Group();
  private readonly predictedPoaMesh: THREE.Mesh;
  private readonly impactGroup = new THREE.Group();
  private readonly trajectoryGroup = new THREE.Group();
  private readonly tracerGroup = new THREE.Group();
  private readonly pennants: WindPennant[] = [];
  private readonly tracerPool = new Map<number, TracerVisual>();
  private readonly tracerHeadGeo = new THREE.SphereGeometry(0.055, 10, 10);
  private readonly tracerHeadMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });
  private readonly tracerStreakGeo: THREE.CylinderGeometry;
  private readonly tracerStreakMat = new THREE.MeshBasicMaterial({
    color: 0xf97316,
    transparent: true,
    opacity: 0.85,
  });

  // Follow Bullet state
  private followPhase: 'IDLE' | 'TRACKING' | 'IMPACT_HOLD' = 'IDLE';
  private impactHoldRemainingSec = 0;
  private lastTrackedImpact: ImpactTelemetry | null = null;
  private lastSeenImpactId = 0;
  private followPos = new THREE.Vector3(0.62, 0.22, 0.42);
  private followLookAt = new THREE.Vector3(0, -0.05, -0.35);
  private latestFollowTelemetry: FollowBulletTelemetry = {
    active: false,
    phase: 'IDLE',
    distanceTraveledM: 0,
    velocityMs: 0,
    kineticEnergyJ: 0,
    timeOfFlightSec: 0,
    hitSurface: null,
  };

  private renderedImpactCount = 0;
  private clockSec = 0;

  constructor(container: HTMLElement) {
    this.container = container;

    // Streak cylinder aligned along +Z (pointing back behind projectile)
    this.tracerStreakGeo = new THREE.CylinderGeometry(0.015, 0.002, 1.4, 6);
    this.tracerStreakGeo.rotateX(Math.PI / 2);
    this.tracerStreakGeo.translate(0, 0, 0.7);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    // Mandatory mobile & iOS Safari DPR cap
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x0b1220, 1);
    container.appendChild(this.renderer.domElement);

    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);
    const aspect = w / h;

    this.opticCamera = new THREE.PerspectiveCamera(45, aspect, 0.12, 6000);
    this.opticCamera.position.set(0, 0, 0);
    this.opticCamera.lookAt(0, 0, -100);

    this.benchCamera = new THREE.PerspectiveCamera(40, aspect, 0.02, 4000);
    this.benchCamera.position.set(0.62, 0.22, 0.42);
    this.benchCamera.lookAt(0, -0.05, -0.35);

    this.targetCamera = new THREE.PerspectiveCamera(45, aspect, 0.05, 4000);
    this.targetCamera.position.set(0.6, 0.35, -96);
    this.targetCamera.lookAt(0, 0, -100);

    this.followCamera = new THREE.PerspectiveCamera(48, aspect, 0.05, 4000);
    this.followCamera.position.copy(this.followPos);
    this.followCamera.lookAt(this.followLookAt);

    // Clean flat-shaded lighting
    const hemi = new THREE.HemisphereLight(0xe2e8f0, 0x1e293b, 1.15);
    this.scene.add(hemi);
    const dir = new THREE.DirectionalLight(0xffffff, 1.0);
    dir.position.set(4, 8, 5);
    this.scene.add(dir);

    // Extended range floor grid out to 2,200 m
    const rangeFloor = new THREE.GridHelper(2400, 120, 0x1e293b, 0x131d31);
    rangeFloor.position.set(0, -1.8, -1100);
    this.scene.add(rangeFloor);

    // Subtle range lane distance markers out to 2,000 m
    this.buildRangeLaneMarkers();

    // Schematic gun rig
    this.scene.add(this.gunView.root);

    // Target calibration board (10 cm minor / 50 cm major grid)
    this.buildCalibrationBoard();
    this.scene.add(this.boardGroup);

    // Green predicted-POA marker on board
    const poaGeo = new THREE.RingGeometry(0.018, 0.032, 20);
    const poaMat = new THREE.MeshBasicMaterial({
      color: 0x22c55e,
      side: THREE.DoubleSide,
    });
    this.predictedPoaMesh = new THREE.Mesh(poaGeo, poaMat);
    this.boardGroup.add(this.predictedPoaMesh);

    this.scene.add(this.impactGroup);
    this.scene.add(this.trajectoryGroup);
    this.scene.add(this.tracerGroup);

    // Wind pennants out to 2,000 m
    this.buildWindPennants();

    // Pointer drag orbit in Target Cam mode
    this.bindTargetCamDrag();

    this.resize();
  }

  get activeCameraMode(): CameraMode {
    return this.cameraMode;
  }

  get followTelemetry(): FollowBulletTelemetry {
    return this.latestFollowTelemetry;
  }

  setCameraMode(mode: CameraMode): void {
    this.cameraMode = mode;
    if (mode !== 'FOLLOW_BULLET') {
      this.followPhase = 'IDLE';
      this.impactHoldRemainingSec = 0;
    }
    this.gunView.setGunBodyVisible(mode === 'BENCH_3_4' || mode === 'FOLLOW_BULLET');
  }

  setTargetCamZoom(zoom: number): void {
    this.targetCamZoom = Math.max(0.5, Math.min(5.0, zoom));
  }

  setLasersVisible(visible: boolean): void {
    this.gunView.setLasersVisible(visible);
  }

  resize(): void {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    const aspect = w / h;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h, false);

    for (const cam of [
      this.opticCamera,
      this.benchCamera,
      this.targetCamera,
      this.followCamera,
    ]) {
      cam.aspect = aspect;
      cam.updateProjectionMatrix();
    }
  }

  /**
   * Computes exact perspective vFOV (radians) for the active optic & zoom.
   * vFOV = 2 * atan(tan(baseVFov / 2) / zoom)
   */
  computeOpticVerticalFovRad(weapon: BaseWeapon): number {
    const sight = weapon.activeSight;
    const baseRad = THREE.MathUtils.degToRad(sight.profile.baseVerticalFovDeg);
    return 2 * Math.atan(Math.tan(baseRad * 0.5) / Math.max(0.5, sight.currentZoom));
  }

  clearVisualImpactsAndArcs(): void {
    while (this.impactGroup.children.length > 0) {
      const child = this.impactGroup.children.pop()!;
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
        (child.material as THREE.Material).dispose();
      }
    }
    this.renderedImpactCount = 0;
    this.lastTrackedImpact = null;
    this.impactHoldRemainingSec = 0;
    this.followPhase = 'IDLE';
    this.clearTrajectoryLines();
    this.syncActiveTracers([]);
  }

  render(
    rawDt: number,
    weapon: BaseWeapon,
    projectiles: ProjectileSystem,
    targetDistanceMeters: number,
    settings: BallisticsSettings,
    predictedDopeAtTarget: DopeEntry | null
  ): void {
    this.clockSec += rawDt;

    // Update optic camera FOV
    const vFovRad = this.computeOpticVerticalFovRad(weapon);
    const vFovDeg = THREE.MathUtils.radToDeg(vFovRad);
    if (Math.abs(this.opticCamera.fov - vFovDeg) > 1e-4) {
      this.opticCamera.fov = vFovDeg;
      this.opticCamera.updateProjectionMatrix();
    }

    // Update Target Cam position & FOV whenever targetDistanceMeters or zoom changes
    this.boardGroup.position.set(0, 0, -targetDistanceMeters);
    this.updateTargetCamera(targetDistanceMeters);

    // Update predicted POA marker (green ring)
    if (predictedDopeAtTarget) {
      this.predictedPoaMesh.visible = true;
      const markerScale = Math.max(0.6, Math.min(4.0, targetDistanceMeters / 100));
      this.predictedPoaMesh.scale.set(markerScale, markerScale, 1);
      this.predictedPoaMesh.position.set(
        predictedDopeAtTarget.windDriftCm / 100,
        predictedDopeAtTarget.dropCm / 100,
        0.008
      );
    } else {
      this.predictedPoaMesh.visible = false;
    }

    // Update schematic gun rig & lasers
    this.gunView.setGunBodyVisible(
      this.cameraMode === 'BENCH_3_4' || this.cameraMode === 'FOLLOW_BULLET'
    );
    this.gunView.update(weapon, targetDistanceMeters);

    // Sync impact markers
    if (projectiles.impacts.length < this.renderedImpactCount) {
      this.clearVisualImpactsAndArcs();
    }
    while (this.renderedImpactCount < projectiles.impacts.length) {
      const imp = projectiles.impacts[this.renderedImpactCount];
      this.addImpactMarker(imp);
      this.renderedImpactCount++;
    }

    // Sync bright tracer meshes on active projectiles
    this.syncActiveTracers(projectiles.activeProjectiles);

    // Rebuild trajectory arcs
    this.rebuildTrajectoryLines(projectiles);

    // Update Follow Bullet camera & live telemetry
    this.updateFollowBulletCamera(rawDt, projectiles, targetDistanceMeters);

    // Animate wind pennants
    this.updateWindPennants(settings);

    const activeCam = this.getActiveCamera();
    this.renderer.render(this.scene, activeCam);
  }

  private getActiveCamera(): THREE.PerspectiveCamera {
    switch (this.cameraMode) {
      case 'OPTIC_LOS':
        return this.opticCamera;
      case 'BENCH_3_4':
        return this.benchCamera;
      case 'TARGET_CAM':
        return this.targetCamera;
      case 'FOLLOW_BULLET':
        return this.followCamera;
    }
  }

  private updateTargetCamera(targetDistanceMeters: number): void {
    const baseFov = 45;
    const fovRad =
      2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(baseFov * 0.5)) / this.targetCamZoom);
    const fovDeg = THREE.MathUtils.radToDeg(fovRad);
    if (Math.abs(this.targetCamera.fov - fovDeg) > 1e-4) {
      this.targetCamera.fov = fovDeg;
      this.targetCamera.updateProjectionMatrix();
    }

    this.targetCamera.position.set(
      0.6 + this.targetOrbitOffset.x,
      0.35 + this.targetOrbitOffset.y,
      -targetDistanceMeters + 4.0
    );
    this.targetCamera.lookAt(0, 0, -targetDistanceMeters);
  }

  private updateFollowBulletCamera(
    rawDt: number,
    projectiles: ProjectileSystem,
    targetDistanceMeters: number
  ): void {
    const active = projectiles.activeProjectiles;
    const impacts = projectiles.impacts;
    const newestImpact = impacts.length > 0 ? impacts[impacts.length - 1] : null;

    // Detect brand new impact while tracking
    if (
      active.length === 0 &&
      newestImpact &&
      newestImpact.projectileId !== this.lastSeenImpactId
    ) {
      this.lastSeenImpactId = newestImpact.projectileId;
      if (this.followPhase === 'TRACKING') {
        this.followPhase = 'IMPACT_HOLD';
        this.impactHoldRemainingSec = IMPACT_HOLD_DURATION_SEC;
        this.lastTrackedImpact = newestImpact;
      }
    }

    if (active.length > 0) {
      // Track centroid of active projectiles (1 bullet or multi-pellet centroid)
      this.followPhase = 'TRACKING';
      this.impactHoldRemainingSec = 0;

      let cx = 0;
      let cy = 0;
      let cz = 0;
      let vx = 0;
      let vy = 0;
      let vz = 0;
      let sumSpeed = 0;
      let sumKe = 0;
      let maxTof = 0;

      for (const p of active) {
        cx += p.position.x;
        cy += p.position.y;
        cz += p.position.z;
        vx += p.velocity.x;
        vy += p.velocity.y;
        vz += p.velocity.z;
        const spd = Math.hypot(p.velocity.x, p.velocity.y, p.velocity.z);
        sumSpeed += spd;
        sumKe += computeKineticEnergyJoules(p.ammunition.projectileMassKg, spd);
        if (p.timeSec > maxTof) maxTof = p.timeSec;
      }
      const n = active.length;
      cx /= n;
      cy /= n;
      cz /= n;
      vx /= n;
      vy /= n;
      vz /= n;

      const vLen = Math.max(1e-4, Math.hypot(vx, vy, vz));
      const dirX = vx / vLen;
      const dirY = vy / vLen;
      const dirZ = vz / vLen;

      // Chase offset (+0.35 m right, +0.25 m up, +1.8 m behind along +Z)
      const desiredPos = new THREE.Vector3(cx + 0.35, cy + 0.25, cz + 1.8);
      // Look ahead along travel path toward board
      const lookAheadDist = Math.min(18, Math.max(4, Math.abs(-targetDistanceMeters - cz) + 2));
      const desiredLook = new THREE.Vector3(
        cx + dirX * lookAheadDist,
        cy + dirY * lookAheadDist,
        cz + dirZ * lookAheadDist
      );

      const alpha = 1 - Math.exp(-14 * rawDt);
      this.followPos.lerp(desiredPos, alpha);
      this.followLookAt.lerp(desiredLook, alpha);
      this.followCamera.position.copy(this.followPos);
      this.followCamera.lookAt(this.followLookAt);

      this.latestFollowTelemetry = {
        active: true,
        phase: 'TRACKING',
        distanceTraveledM: Math.max(0, -cz),
        velocityMs: sumSpeed / n,
        kineticEnergyJ: sumKe / n,
        timeOfFlightSec: maxTof,
        hitSurface: null,
      };
      return;
    }

    if (this.followPhase === 'IMPACT_HOLD' && this.lastTrackedImpact) {
      this.impactHoldRemainingSec -= rawDt;
      const ip = this.lastTrackedImpact.impactPoint;
      const holdPos = new THREE.Vector3(ip.x + 0.55, ip.y + 0.3, ip.z + 2.4);
      const holdLook = new THREE.Vector3(ip.x, ip.y, ip.z);

      const alpha = 1 - Math.exp(-8 * rawDt);
      this.followPos.lerp(holdPos, alpha);
      this.followLookAt.lerp(holdLook, alpha);
      this.followCamera.position.copy(this.followPos);
      this.followCamera.lookAt(this.followLookAt);

      this.latestFollowTelemetry = {
        active: true,
        phase: 'IMPACT_HOLD',
        distanceTraveledM: this.lastTrackedImpact.distanceMeters,
        velocityMs: this.lastTrackedImpact.impactVelocityMs,
        kineticEnergyJ: this.lastTrackedImpact.impactKineticEnergyJ,
        timeOfFlightSec: this.lastTrackedImpact.timeOfFlightSec,
        hitSurface: this.lastTrackedImpact.hitSurface,
      };

      if (this.impactHoldRemainingSec <= 0) {
        this.followPhase = 'IDLE';
      }
      return;
    }

    // IDLE: rest smoothly at Bench 3/4 view
    this.followPhase = 'IDLE';
    const restPos = new THREE.Vector3(0.62, 0.22, 0.42);
    const restLook = new THREE.Vector3(0, -0.05, -0.35);
    const alpha = 1 - Math.exp(-6 * rawDt);
    this.followPos.lerp(restPos, alpha);
    this.followLookAt.lerp(restLook, alpha);
    this.followCamera.position.copy(this.followPos);
    this.followCamera.lookAt(this.followLookAt);

    this.latestFollowTelemetry = {
      active: false,
      phase: 'IDLE',
      distanceTraveledM: 0,
      velocityMs: 0,
      kineticEnergyJ: 0,
      timeOfFlightSec: 0,
      hitSurface: null,
    };
  }

  private syncActiveTracers(activeProjectiles: readonly ActiveProjectile[]): void {
    const aliveIds = new Set<number>();

    for (const p of activeProjectiles) {
      aliveIds.add(p.id);
      let tv = this.tracerPool.get(p.id);
      if (!tv) {
        const group = new THREE.Group();
        const head = new THREE.Mesh(this.tracerHeadGeo, this.tracerHeadMat);
        const streak = new THREE.Mesh(this.tracerStreakGeo, this.tracerStreakMat);
        group.add(head);
        group.add(streak);
        this.tracerGroup.add(group);
        tv = { group, head, streak };
        this.tracerPool.set(p.id, tv);
      }

      tv.group.position.set(p.position.x, p.position.y, p.position.z);
      // Orient streak behind velocity direction
      const targetPt = new THREE.Vector3(
        p.position.x + p.velocity.x,
        p.position.y + p.velocity.y,
        p.position.z + p.velocity.z
      );
      tv.group.lookAt(targetPt);
      // Scale tracer slightly with distance so it stays visible from Optic LOS & Target Cam
      const distScale = Math.max(0.6, Math.min(3.0, Math.abs(p.position.z) / 250 + 0.6));
      tv.head.scale.setScalar(distScale);
      tv.streak.scale.set(distScale * 0.7, distScale * 0.7, Math.max(0.6, distScale));
    }

    for (const [id, tv] of this.tracerPool.entries()) {
      if (!aliveIds.has(id)) {
        this.tracerGroup.remove(tv.group);
        this.tracerPool.delete(id);
      }
    }
  }

  private bindTargetCamDrag(): void {
    const dom = this.renderer.domElement;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;

    dom.addEventListener('pointerdown', (e) => {
      if (this.cameraMode !== 'TARGET_CAM') return;
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
    });

    window.addEventListener('pointermove', (e) => {
      if (!dragging || this.cameraMode !== 'TARGET_CAM') return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      this.targetOrbitOffset.x = Math.max(-3.5, Math.min(3.5, this.targetOrbitOffset.x - dx * 0.01));
      this.targetOrbitOffset.y = Math.max(-1.5, Math.min(2.5, this.targetOrbitOffset.y + dy * 0.01));
    });

    const endDrag = () => {
      dragging = false;
    };
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);
  }

  private buildCalibrationBoard(): void {
    const half = BOARD_SIZE_M * 0.5;

    // High-contrast white flat plane
    const planeGeo = new THREE.PlaneGeometry(BOARD_SIZE_M, BOARD_SIZE_M);
    const planeMat = new THREE.MeshBasicMaterial({
      color: 0xf8fafc,
      side: THREE.DoubleSide,
    });
    const plane = new THREE.Mesh(planeGeo, planeMat);
    this.boardGroup.add(plane);

    // Exact 10 cm minor / 50 cm major grid lines
    const minorPts: number[] = [];
    const majorPts: number[] = [];
    const steps = Math.round(BOARD_SIZE_M / 0.1);
    for (let i = 0; i <= steps; i++) {
      const coord = -half + i * 0.1;
      const isMajor = Math.abs(Math.round(coord * 10) % 5) === 0;
      const targetArr = isMajor ? majorPts : minorPts;
      targetArr.push(coord, -half, 0.002, coord, half, 0.002);
      targetArr.push(-half, coord, 0.002, half, coord, 0.002);
    }

    const minorGeo = new THREE.BufferGeometry();
    minorGeo.setAttribute('position', new THREE.Float32BufferAttribute(minorPts, 3));
    this.boardGroup.add(
      new THREE.LineSegments(
        minorGeo,
        new THREE.LineBasicMaterial({ color: 0xcbd5e1 })
      )
    );

    const majorGeo = new THREE.BufferGeometry();
    majorGeo.setAttribute('position', new THREE.Float32BufferAttribute(majorPts, 3));
    this.boardGroup.add(
      new THREE.LineSegments(
        majorGeo,
        new THREE.LineBasicMaterial({ color: 0x475569 })
      )
    );

    // Center bullseye cross (X=0, Y=0)
    const centerGeo = new THREE.BufferGeometry();
    centerGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(
        [-half, 0, 0.004, half, 0, 0.004, 0, -half, 0.004, 0, half, 0.004],
        3
      )
    );
    this.boardGroup.add(
      new THREE.LineSegments(
        centerGeo,
        new THREE.LineBasicMaterial({ color: 0x0f172a })
      )
    );

    // 5 cm center reference ring
    const bullGeo = new THREE.RingGeometry(0.045, 0.052, 24);
    const bullMesh = new THREE.Mesh(
      bullGeo,
      new THREE.MeshBasicMaterial({ color: 0x0f172a, side: THREE.DoubleSide })
    );
    bullMesh.position.z = 0.005;
    this.boardGroup.add(bullMesh);
  }

  private buildRangeLaneMarkers(): void {
    const postMat = new THREE.MeshBasicMaterial({ color: 0x334155 });
    const capMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });

    for (const dist of LANE_MARKER_DISTANCES_M) {
      const xPos = 3.2 + (dist / 2000) * 3.0;
      const scale = Math.max(1, dist / 600);
      const post = new THREE.Mesh(
        new THREE.BoxGeometry(0.12 * scale, 1.4 * scale, 0.12 * scale),
        postMat
      );
      post.position.set(xPos, -1.8 + 0.7 * scale, -dist);
      this.scene.add(post);

      const cap = new THREE.Mesh(
        new THREE.BoxGeometry(0.24 * scale, 0.24 * scale, 0.24 * scale),
        capMat
      );
      cap.position.set(xPos, -1.8 + 1.5 * scale, -dist);
      this.scene.add(cap);
    }
  }

  private buildWindPennants(): void {
    const poleMat = new THREE.MeshBasicMaterial({ color: 0x94a3b8 });
    const flagMat = new THREE.MeshBasicMaterial({
      color: 0xf97316,
      side: THREE.DoubleSide,
    });

    for (const dist of PENNANT_DISTANCES_M) {
      const group = new THREE.Group();
      const sizeScale = Math.max(1.0, Math.min(2.8, 0.8 + dist / 700));
      const xOffset = -2.2 - (dist / 2000) * 4.5;
      group.position.set(xOffset, -1.8, -dist);

      const poleH = 2.2 * sizeScale;
      const poleGeo = new THREE.CylinderGeometry(0.028 * sizeScale, 0.028 * sizeScale, poleH, 6);
      const pole = new THREE.Mesh(poleGeo, poleMat);
      pole.position.y = poleH * 0.5;
      group.add(pole);

      const shape = new THREE.BufferGeometry();
      const verts = new Float32Array([
        0, 0.26 * sizeScale, 0,
        0, -0.26 * sizeScale, 0,
        1.25 * sizeScale, 0, 0,
      ]);
      shape.setAttribute('position', new THREE.BufferAttribute(verts, 3));
      const flagMesh = new THREE.Mesh(shape, flagMat);
      flagMesh.position.y = poleH - 0.22 * sizeScale;
      group.add(flagMesh);

      this.scene.add(group);
      this.pennants.push({ group, flagMesh, distanceM: dist });
    }
  }

  private updateWindPennants(settings: BallisticsSettings): void {
    const wx = settings.simplifiedNoWind ? 0 : settings.windVectorMs.x;
    const wz = settings.simplifiedNoWind ? 0 : settings.windVectorMs.z;
    const speed = Math.hypot(wx, wz);

    for (let i = 0; i < this.pennants.length; i++) {
      const p = this.pennants[i];
      if (speed < 0.05) {
        p.flagMesh.rotation.set(0, 0, -Math.PI * 0.45);
        p.flagMesh.scale.set(0.55, 1, 1);
      } else {
        const yaw = Math.atan2(-wz, wx);
        const flutter = Math.sin(this.clockSec * (4 + speed * 0.6) + i * 1.7) * 0.08;
        const lift = -Math.max(0, 0.35 - speed * 0.03);
        p.flagMesh.rotation.set(0, yaw + flutter, lift);
        p.flagMesh.scale.set(Math.min(1.6, 0.7 + speed * 0.06), 1, 1);
      }
    }
  }

  private addImpactMarker(impact: ImpactTelemetry): void {
    if (impact.hitSurface !== 'CALIBRATION_BOARD') return;
    const radius = Math.max(0.012, Math.min(0.12, (impact.distanceMeters / 100) * 0.016));
    const geo = new THREE.CircleGeometry(radius, 14);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xef4444,
      side: THREE.DoubleSide,
    });
    const dot = new THREE.Mesh(geo, mat);
    dot.position.set(impact.impactPoint.x, impact.impactPoint.y, impact.impactPoint.z + 0.014);
    this.impactGroup.add(dot);
  }

  private clearTrajectoryLines(): void {
    while (this.trajectoryGroup.children.length > 0) {
      const child = this.trajectoryGroup.children.pop()!;
      if (child instanceof THREE.Line) {
        child.geometry.dispose();
        (child.material as THREE.Material).dispose();
      }
    }
  }

  private rebuildTrajectoryLines(projectiles: ProjectileSystem): void {
    this.clearTrajectoryLines();

    const drawStrip = (samples: readonly TrajectorySample[], v0: number, opacity: number) => {
      if (samples.length < 2) return;
      const positions = new Float32Array(samples.length * 3);
      const colors = new Float32Array(samples.length * 3);
      const color = new THREE.Color();

      for (let i = 0; i < samples.length; i++) {
        const s = samples[i];
        positions[i * 3] = s.position.x;
        positions[i * 3 + 1] = s.position.y;
        positions[i * 3 + 2] = s.position.z;

        const ratio = Math.max(0, Math.min(1, s.velocityMs / Math.max(1, v0)));
        color.setHSL(ratio * 0.52, 0.95, 0.58);
        colors[i * 3] = color.r;
        colors[i * 3 + 1] = color.g;
        colors[i * 3 + 2] = color.b;
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      const mat = new THREE.LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity,
      });
      this.trajectoryGroup.add(new THREE.Line(geo, mat));
    };

    for (const traj of projectiles.completedTrajectories) {
      drawStrip(traj.samples, traj.initialVelocityMs, 0.72);
    }
    for (const active of projectiles.activeProjectiles) {
      drawStrip(active.samples, active.initialVelocityMs, 1.0);
    }
  }
}
