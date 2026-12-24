// Three.js Optic LOS & Bench 3/4 viewport, 10 cm / 50 cm calibration board,
// velocity-colored trajectory arcs, impact markers, and 3 animated wind pennants.

import * as THREE from 'three';
import { BaseWeapon } from '../sim/BaseWeapon.ts';
import { ProjectileSystem } from '../sim/ProjectileSystem.ts';
import { BallisticsSettings, DopeEntry, ImpactTelemetry, TrajectorySample } from '../sim/types.ts';
import { SchematicGunView } from './SchematicGunView.ts';

export type CameraMode = 'OPTIC_LOS' | 'BENCH_3_4';

const BOARD_SIZE_M = 6.0;
const PENNANT_DISTANCES_M = [50, 250, 500];

interface WindPennant {
  group: THREE.Group;
  flagMesh: THREE.Mesh;
  distanceM: number;
}

export class OpticViewport {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly opticCamera: THREE.PerspectiveCamera;
  readonly benchCamera: THREE.PerspectiveCamera;
  readonly gunView = new SchematicGunView();

  private readonly container: HTMLElement;
  private cameraMode: CameraMode = 'OPTIC_LOS';

  private readonly boardGroup = new THREE.Group();
  private readonly predictedPoaMesh: THREE.Mesh;
  private readonly impactGroup = new THREE.Group();
  private readonly trajectoryGroup = new THREE.Group();
  private readonly pennants: WindPennant[] = [];

  private lastTargetDistanceM = 100;
  private renderedImpactCount = 0;
  private clockSec = 0;

  constructor(container: HTMLElement) {
    this.container = container;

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

    this.opticCamera = new THREE.PerspectiveCamera(45, w / h, 0.12, 6000);
    this.opticCamera.position.set(0, 0, 0);
    this.opticCamera.lookAt(0, 0, -100);

    this.benchCamera = new THREE.PerspectiveCamera(40, w / h, 0.02, 2000);
    this.benchCamera.position.set(0.62, 0.22, 0.42);
    this.benchCamera.lookAt(0, -0.05, -0.35);

    // Clean flat-shaded lighting
    const hemi = new THREE.HemisphereLight(0xe2e8f0, 0x1e293b, 1.15);
    this.scene.add(hemi);
    const dir = new THREE.DirectionalLight(0xffffff, 1.0);
    dir.position.set(4, 8, 5);
    this.scene.add(dir);

    // Subtle range floor grid far below LOS (-1.8 m) for spatial depth in Bench & Optic views
    const rangeFloor = new THREE.GridHelper(1600, 160, 0x1e293b, 0x131d31);
    rangeFloor.position.set(0, -1.8, -800);
    this.scene.add(rangeFloor);

    // Schematic gun rig
    this.scene.add(this.gunView.root);

    // Target calibration board (10 cm minor / 50 cm major grid)
    this.buildCalibrationBoard();
    this.scene.add(this.boardGroup);

    // Green predicted-POA marker on board
    const poaGeo = new THREE.RingGeometry(0.014, 0.026, 20);
    const poaMat = new THREE.MeshBasicMaterial({
      color: 0x22c55e,
      side: THREE.DoubleSide,
    });
    this.predictedPoaMesh = new THREE.Mesh(poaGeo, poaMat);
    this.boardGroup.add(this.predictedPoaMesh);

    this.scene.add(this.impactGroup);
    this.scene.add(this.trajectoryGroup);

    // 3 Wind pennants at 50m, 250m, 500m
    this.buildWindPennants();

    this.resize();
  }

  get activeCameraMode(): CameraMode {
    return this.cameraMode;
  }

  setCameraMode(mode: CameraMode): void {
    this.cameraMode = mode;
    this.gunView.setGunBodyVisible(mode === 'BENCH_3_4');
  }

  setLasersVisible(visible: boolean): void {
    this.gunView.setLasersVisible(visible);
  }

  resize(): void {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h, false);
    this.opticCamera.aspect = w / h;
    this.opticCamera.updateProjectionMatrix();
    this.benchCamera.aspect = w / h;
    this.benchCamera.updateProjectionMatrix();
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
    this.clearTrajectoryLines();
  }

  render(
    dt: number,
    weapon: BaseWeapon,
    projectiles: ProjectileSystem,
    targetDistanceMeters: number,
    settings: BallisticsSettings,
    predictedDopeAtTarget: DopeEntry | null
  ): void {
    this.clockSec += dt;

    // Update optic camera FOV
    const vFovRad = this.computeOpticVerticalFovRad(weapon);
    const vFovDeg = THREE.MathUtils.radToDeg(vFovRad);
    if (Math.abs(this.opticCamera.fov - vFovDeg) > 1e-4) {
      this.opticCamera.fov = vFovDeg;
      this.opticCamera.updateProjectionMatrix();
    }

    // Update target board Z position
    if (Math.abs(this.lastTargetDistanceM - targetDistanceMeters) > 1e-4) {
      this.lastTargetDistanceM = targetDistanceMeters;
    }
    this.boardGroup.position.set(0, 0, -targetDistanceMeters);

    // Update predicted POA marker (green ring)
    if (predictedDopeAtTarget) {
      this.predictedPoaMesh.visible = true;
      const markerScale = Math.max(0.6, targetDistanceMeters / 100);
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
    this.gunView.setGunBodyVisible(this.cameraMode === 'BENCH_3_4');
    this.gunView.update(weapon, targetDistanceMeters);

    // Sync impact markers
    if (projectiles.impacts.length < this.renderedImpactCount) {
      this.clearVisualImpactsAndArcs();
    }
    while (this.renderedImpactCount < projectiles.impacts.length) {
      this.addImpactMarker(projectiles.impacts[this.renderedImpactCount]);
      this.renderedImpactCount++;
    }

    // Rebuild trajectory arcs (lightweight line strips)
    this.rebuildTrajectoryLines(projectiles);

    // Animate 3 wind pennants
    this.updateWindPennants(settings);

    const activeCam =
      this.cameraMode === 'OPTIC_LOS' ? this.opticCamera : this.benchCamera;
    this.renderer.render(this.scene, activeCam);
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

    // Minor 10 cm grid lines
    const minorPts: number[] = [];
    const majorPts: number[] = [];
    const steps = Math.round(BOARD_SIZE_M / 0.1);
    for (let i = 0; i <= steps; i++) {
      const coord = -half + i * 0.1;
      const isMajor = Math.abs(Math.round(coord * 10) % 5) === 0;
      const targetArr = isMajor ? majorPts : minorPts;
      // Vertical line
      targetArr.push(coord, -half, 0.002, coord, half, 0.002);
      // Horizontal line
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

    // Small 5 cm center reference diamond/circle
    const bullGeo = new THREE.RingGeometry(0.045, 0.052, 24);
    const bullMesh = new THREE.Mesh(
      bullGeo,
      new THREE.MeshBasicMaterial({ color: 0x0f172a, side: THREE.DoubleSide })
    );
    bullMesh.position.z = 0.005;
    this.boardGroup.add(bullMesh);
  }

  private buildWindPennants(): void {
    const poleMat = new THREE.MeshBasicMaterial({ color: 0x94a3b8 });
    const flagMat = new THREE.MeshBasicMaterial({
      color: 0xf97316,
      side: THREE.DoubleSide,
    });

    for (const dist of PENNANT_DISTANCES_M) {
      const group = new THREE.Group();
      const xOffset = -1.8 - (dist / 500) * 1.6;
      group.position.set(xOffset, -1.8, -dist);

      const poleGeo = new THREE.CylinderGeometry(0.025, 0.025, 2.2, 6);
      const pole = new THREE.Mesh(poleGeo, poleMat);
      pole.position.y = 1.1;
      group.add(pole);

      // Triangle pennant pointing along +X by default
      const shape = new THREE.BufferGeometry();
      const verts = new Float32Array([
        0, 0.25, 0,
        0, -0.25, 0,
        1.2, 0, 0,
      ]);
      shape.setAttribute('position', new THREE.BufferAttribute(verts, 3));
      const flagMesh = new THREE.Mesh(shape, flagMat);
      flagMesh.position.y = 2.0;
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
        // Limp downward when no wind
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
    const radius = Math.max(0.01, (impact.distanceMeters / 100) * 0.015);
    const geo = new THREE.CircleGeometry(radius, 14);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xef4444,
      side: THREE.DoubleSide,
    });
    const dot = new THREE.Mesh(geo, mat);
    dot.position.set(impact.impactPoint.x, impact.impactPoint.y, impact.impactPoint.z + 0.012);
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

        // Velocity-colored gradient: high velocity = cyan/yellow, low velocity = orange/red
        const ratio = Math.max(0, Math.min(1, s.velocityMs / Math.max(1, v0)));
        // Hue 0.0 (red) -> 0.52 (cyan)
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
