// Procedural flat-shaded Three.js schematic gun rig driven by authoritative WeaponState.
// Zero external .glb models or textures.

import * as THREE from 'three';
import { BaseWeapon } from '../sim/BaseWeapon.ts';
import { computeBoreDirectionFromAngles, computeMuzzleOrigin } from '../sim/math.ts';

const COLOR_BOLT_FORWARD = 0x22c55e; // Green
const COLOR_BOLT_CYCLING = 0xf59e0b; // Amber
const COLOR_BOLT_BACK = 0xef4444;    // Red

export class SchematicGunView {
  readonly root = new THREE.Group();
  readonly weaponGroup = new THREE.Group();
  readonly laserGroup = new THREE.Group();

  private readonly receiverMesh: THREE.Mesh;
  private readonly opticMesh: THREE.Mesh;
  private readonly barrelPivot = new THREE.Group();
  private readonly barrelMesh: THREE.Mesh;
  private readonly barrelMeshRight: THREE.Mesh;
  private readonly muzzleDeviceMesh: THREE.Mesh;
  private readonly boltMesh: THREE.Mesh;
  private readonly boltMat: THREE.MeshStandardMaterial;
  private readonly brassRounds: THREE.Mesh[] = [];
  private readonly magMesh: THREE.Mesh;

  private readonly losLaserLine: THREE.Line;
  private readonly boreLaserLine: THREE.Line;

  constructor() {
    this.root.add(this.weaponGroup);
    this.root.add(this.laserGroup);

    const flatMat = (color: number, metalness = 0.25, roughness = 0.65) =>
      new THREE.MeshStandardMaterial({
        color,
        flatShading: true,
        metalness,
        roughness,
      });

    // Receiver box (dark gray)
    const receiverGeo = new THREE.BoxGeometry(0.056, 0.068, 0.24);
    this.receiverMesh = new THREE.Mesh(receiverGeo, flatMat(0x334155, 0.3, 0.6));
    this.weaponGroup.add(this.receiverMesh);

    // Sight / optic block mounted at LOS (0, 0, 0)
    const opticGeo = new THREE.BoxGeometry(0.036, 0.036, 0.14);
    this.opticMesh = new THREE.Mesh(opticGeo, flatMat(0x1e293b, 0.4, 0.5));
    this.weaponGroup.add(this.opticMesh);

    // Barrel pivot (tilts down on BREAK_OPEN)
    this.weaponGroup.add(this.barrelPivot);

    // Primary barrel cylinder (aligned along -Z, unit length 1.0 scaled by barrelLengthMm)
    const barrelGeo = new THREE.CylinderGeometry(0.011, 0.013, 1, 10);
    barrelGeo.rotateX(Math.PI / 2);
    this.barrelMesh = new THREE.Mesh(barrelGeo, flatMat(0x475569, 0.5, 0.45));
    this.barrelPivot.add(this.barrelMesh);

    // Secondary side-by-side barrel (visible when chamberCount === 2)
    this.barrelMeshRight = new THREE.Mesh(barrelGeo, flatMat(0x475569, 0.5, 0.45));
    this.barrelPivot.add(this.barrelMeshRight);

    // Muzzle device cylinder (suppressor / brake)
    const muzzleGeo = new THREE.CylinderGeometry(0.02, 0.02, 1, 12);
    muzzleGeo.rotateX(Math.PI / 2);
    this.muzzleDeviceMesh = new THREE.Mesh(muzzleGeo, flatMat(0x111827, 0.45, 0.5));
    this.barrelPivot.add(this.muzzleDeviceMesh);

    // Moving color-coded bolt box
    this.boltMat = new THREE.MeshStandardMaterial({
      color: COLOR_BOLT_FORWARD,
      flatShading: true,
      metalness: 0.3,
      roughness: 0.4,
    });
    const boltGeo = new THREE.BoxGeometry(0.04, 0.028, 0.085);
    this.boltMesh = new THREE.Mesh(boltGeo, this.boltMat);
    this.weaponGroup.add(this.boltMesh);

    // Brass chamber cylinders (up to 2 for double-barrel)
    const brassGeo = new THREE.CylinderGeometry(0.008, 0.008, 0.058, 10);
    brassGeo.rotateX(Math.PI / 2);
    const brassMat = flatMat(0xeab308, 0.75, 0.25);
    for (let i = 0; i < 2; i++) {
      const mesh = new THREE.Mesh(brassGeo, brassMat);
      this.barrelPivot.add(mesh);
      this.brassRounds.push(mesh);
    }

    // Detachable magazine box
    const magGeo = new THREE.BoxGeometry(0.032, 0.14, 0.068);
    this.magMesh = new THREE.Mesh(magGeo, flatMat(0x1f2937, 0.2, 0.7));
    this.weaponGroup.add(this.magMesh);

    // LOS Laser (Cyan) along (0,0,0) -> (0,0,-Z)
    const losGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0, -100),
    ]);
    const losMat = new THREE.LineBasicMaterial({
      color: 0x06b6d4,
      transparent: true,
      opacity: 0.85,
    });
    this.losLaserLine = new THREE.Line(losGeo, losMat);
    this.laserGroup.add(this.losLaserLine);

    // Bore Laser (Magenta) from muzzle along physical pitched/yawed bore vector
    const boreGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, -0.05, -0.5),
      new THREE.Vector3(0, -0.05, -100),
    ]);
    const boreMat = new THREE.LineBasicMaterial({
      color: 0xec4899,
      transparent: true,
      opacity: 0.9,
    });
    this.boreLaserLine = new THREE.Line(boreGeo, boreMat);
    this.laserGroup.add(this.boreLaserLine);
  }

  setGunBodyVisible(visible: boolean): void {
    this.weaponGroup.visible = visible;
  }

  setLasersVisible(visible: boolean): void {
    this.laserGroup.visible = visible;
  }

  update(weapon: BaseWeapon, targetDistanceMeters: number): void {
    const sight = weapon.activeSight.profile;
    const muzzle = computeMuzzleOrigin(sight);
    const barrelLenM = weapon.barrelLengthMm / 1000;
    const state = weapon.state;
    const progress = weapon.getManipulationProgress();

    // Optic sits at LOS (0, 0, 0)
    this.opticMesh.position.set(0, 0, 0);

    // Bore axis center (X, Y) relative to active sight LOS
    const boreX = muzzle.x;
    const boreY = muzzle.y;
    const breechZ = muzzle.z + barrelLenM;

    // Receiver positioned around breech
    this.receiverMesh.position.set(boreX, boreY - 0.008, breechZ + 0.08);

    // Barrel pivot at breech
    this.barrelPivot.position.set(boreX, boreY, breechZ);

    // Break-open tilt animation (purely driven by FeedMechanismType & WeaponState)
    let tiltAngle = 0;
    if (weapon.profile.feedMechanism === 'BREAK_OPEN') {
      if (state.activeOperation === 'RELOAD_BREAK_OPEN') {
        tiltAngle = -0.65 * progress.phaseProgress;
      } else if (state.activeOperation === 'RELOAD_BREAK_CLOSE') {
        tiltAngle = -0.65 * (1 - progress.phaseProgress);
      } else if (state.breakOpenState) {
        tiltAngle = -0.65;
      }
    }
    this.barrelPivot.rotation.x = tiltAngle;

    // Barrels (1 or 2 side-by-side based on chamberCount)
    const isTwin = weapon.profile.chamberCount >= 2;
    this.barrelMesh.scale.set(1, 1, barrelLenM);
    this.barrelMesh.position.set(isTwin ? -0.013 : 0, 0, -barrelLenM * 0.5);

    this.barrelMeshRight.visible = isTwin;
    if (isTwin) {
      this.barrelMeshRight.scale.set(1, 1, barrelLenM);
      this.barrelMeshRight.position.set(0.013, 0, -barrelLenM * 0.5);
    }

    // Muzzle device cylinder
    const muzzleId = weapon.currentMuzzleDevice.id;
    if (muzzleId === 'muzzle-suppressor') {
      this.muzzleDeviceMesh.visible = true;
      this.muzzleDeviceMesh.scale.set(1.0, 1.0, 0.17);
      this.muzzleDeviceMesh.position.set(0, 0, -barrelLenM - 0.085);
    } else if (muzzleId === 'muzzle-brake') {
      this.muzzleDeviceMesh.visible = true;
      this.muzzleDeviceMesh.scale.set(0.85, 0.85, 0.065);
      this.muzzleDeviceMesh.position.set(0, 0, -barrelLenM - 0.032);
    } else {
      this.muzzleDeviceMesh.visible = false;
    }

    // Bolt travel & color strictly driven by ActionState + ManipulationProgress
    const boltTravel = 0.095;
    let boltOffsetZ = 0;
    if (state.actionState === 'BACK') {
      boltOffsetZ = boltTravel;
    } else if (state.actionState === 'CYCLING') {
      if (progress.operation === 'CYCLE_ACTION') {
        // Smooth out-and-back triangle wave
        const t = progress.phaseProgress;
        boltOffsetZ = t < 0.5 ? (t / 0.5) * boltTravel : ((1 - t) / 0.5) * boltTravel;
      } else if (progress.operation === 'RELOAD_CHAMBER') {
        boltOffsetZ = (1 - progress.phaseProgress) * boltTravel;
      } else {
        boltOffsetZ = boltTravel * 0.5;
      }
    }
    this.boltMesh.position.set(boreX + 0.012, boreY + 0.012, breechZ + 0.045 + boltOffsetZ);

    if (state.actionState === 'FORWARD') {
      this.boltMat.color.setHex(COLOR_BOLT_FORWARD);
    } else if (state.actionState === 'CYCLING') {
      this.boltMat.color.setHex(COLOR_BOLT_CYCLING);
    } else {
      this.boltMat.color.setHex(COLOR_BOLT_BACK);
    }

    // Brass chamber cylinder(s) tied directly to state.chambers[i].chambered
    for (let i = 0; i < this.brassRounds.length; i++) {
      const slot = state.chambers[i];
      const mesh = this.brassRounds[i];
      if (!slot) {
        mesh.visible = false;
        continue;
      }
      mesh.visible = slot.chambered;
      const lateral = isTwin ? (i === 0 ? -0.013 : 0.013) : 0;
      // Slightly raised/visible in ejection port or exposed breech
      mesh.position.set(lateral, isTwin ? 0.0 : 0.014, -0.025);
    }

    // Detachable magazine box reacting to insertedMagazine & reload milestones
    if (weapon.profile.feedMechanism === 'DETACHABLE_MAG') {
      const baseMagY = boreY - 0.095;
      const magZ = breechZ + 0.055;
      if (state.activeOperation === 'RELOAD_REMOVE_MAG') {
        this.magMesh.visible = true;
        this.magMesh.position.set(boreX, baseMagY - progress.phaseProgress * 0.18, magZ);
      } else if (state.activeOperation === 'RELOAD_INSERT_MAG') {
        this.magMesh.visible = true;
        this.magMesh.position.set(boreX, baseMagY - (1 - progress.phaseProgress) * 0.18, magZ);
      } else if (state.insertedMagazine !== null) {
        this.magMesh.visible = true;
        this.magMesh.position.set(boreX, baseMagY, magZ);
      } else {
        // Visibly absent when MAGAZINE_REMOVED committed (including after INTERRUPT_HOLSTER)
        this.magMesh.visible = false;
      }
    } else {
      this.magMesh.visible = false;
    }

    // Update LOS (Cyan) and Bore (Magenta) lasers
    const laserDist = Math.max(10, targetDistanceMeters);
    const losAttr = this.losLaserLine.geometry.getAttribute('position') as THREE.BufferAttribute;
    losAttr.setXYZ(0, 0, 0, 0);
    losAttr.setXYZ(1, 0, 0, -laserDist);
    losAttr.needsUpdate = true;

    const launchAngles = weapon.getCurrentNominalLaunchAngles();
    const boreDir = computeBoreDirectionFromAngles(launchAngles);
    const boreAttr = this.boreLaserLine.geometry.getAttribute('position') as THREE.BufferAttribute;
    boreAttr.setXYZ(0, muzzle.x, muzzle.y, muzzle.z);
    boreAttr.setXYZ(
      1,
      muzzle.x + boreDir.x * laserDist,
      muzzle.y + boreDir.y * laserDist,
      muzzle.z + boreDir.z * laserDist
    );
    boreAttr.needsUpdate = true;
  }
}
