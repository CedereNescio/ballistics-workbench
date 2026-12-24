# Weapon, Optics & Ballistics Math Workbench — Spec (Final v1)

## 1. Objective, Hosting & Hard Scope Cap
Build a lean, math-first browser workbench (Vite + TypeScript + Three.js + SVG reticle + `lil-gui`) designed for both **Desktop** and **Mobile (iOS Safari / Chrome)** and hosted on **GitHub Pages**. The workbench validates a universal mechanism-based `BaseWeapon` architecture, milestone-driven manipulation/interruption, physical bore-angle MIL zeroing, modifier caching, decoupled recoil outputs, and `240 Hz` stepped projectile ballistics.

### Project Scaffold & Deployment (Fresh Repo Setup)
- Minimal Vite + TypeScript config (`package.json`, `tsconfig.json`, `index.html`, `vite.config.ts` with `base: './'` for GitHub Pages).
- Dependencies: `three`, `lil-gui`. DevDependencies: `vite`, `typescript`, `@types/three`, `tsx`.
- Script: `"verify-sim": "tsx src/sim/verify.ts"`.
- Deployment: `.github/workflows/deploy.yml` building `dist/` and deploying to GitHub Pages on push to `main`.

### Explicitly Out of Scope (Do Not Build)
- External `.glb` / 3D models, textures, lighting polish, or authored animation clips (use flat-shaded Three.js primitives only)
- 7-region anatomy dummy, armor plates, penetration/ricochet chains, or 2D elevation/windage profile canvases
- Deployable bipods, uphill/downhill slope angles, flip magnifiers, SFP reticles, or ammo sub-variants (calibre-first only, with one optional `Subsonic` velocity override toggle to compare suppressed drop)
- Player movement, AI actors, inventory UI, or audio assets

---

## 2. Folder Structure & Strict Decoupling
```text
src/
  sim/                      # PURE TYPESCRIPT — ZERO Three.js or DOM imports
    types.ts                # Authoritative contracts & enums
    math.ts                 # Right-handed Vec3, Mulberry32 PRNG, 2D Gaussian, derived KE
    BaseMagazine.ts         # Persistent magazine entity + MagazineProfile
    ZeroSolver.ts           # Deterministic 240 Hz RK2 bore-angle convergence solver
    BaseWeapon.ts           # Universal mechanical coordinator + modifier caching
    ManipulationRunner.ts   # Deterministic milestone timer (mocks AnimationPlayer)
    ProjectileSystem.ts     # Fixed 240 Hz RK2 flight, relative-air wind drag, stepped raycasts
    DopeCalculator.ts       # Deterministic range table generator (25m–800m)
    presets.ts              # 3 representative weapons, optics/sights, muzzle devices
    verify.ts               # Automated assertion suite (npm run verify-sim)
  render/
    SchematicGunView.ts     # Primitive receiver, barrel, moving bolt, brass round, mag box, lasers
    OpticViewport.ts        # Optic LOS & Bench cameras, 10 cm target board, trajectory arcs, impacts
    ReticleOverlay.ts       # Exact FOV-calibrated 2D SVG FFP MIL reticle
  ui/
    WorkbenchUI.ts          # Responsive Desktop + Mobile HUD, lil-gui, turret clickers, DOPE, log
  main.ts
```

---

## 3. Core Simulation Rules (`src/sim/`)

### 3.1 Coordinate System & Units (Matches Three.js & Godot)
- Right-handed SI metric: `+X` = Right, `+Y` = Up, `-Z` = Forward (Downrange).
- Active Sight Line of Sight (LOS) origin = `(0, 0, 0)`, aiming along `(0, 0, -1)`.
- Target calibration board plane sits at `z = -targetDistanceMeters` (measured from the optic plane).
- Muzzle origin relative to active sight:
  $$\vec{p}_{\text{muzzle}} = \big(-\text{lateralOffsetMeters},\ -\text{heightOverBoreMeters},\ -\text{muzzleForwardOffsetMeters}\big)$$
- Standardized angular units: `1 MIL = 0.001 rad`; `1 turret click = 0.1 MIL = 0.0001 rad`.
- Bore direction from pitch $\theta$ (`+` up) and yaw $\psi$ (`+` right):
  $$\vec{d}(\theta, \psi) = \big(\sin\psi\cos\theta,\ \sin\theta,\ -\cos\psi\cos\theta\big)$$

### 3.2 `BaseWeapon` & Universal Mechanism Rules
- **Zero firearm-category branching:** Never branch on firearm labels (`rifle`, `shotgun`, `sniper`). Drive all behavior strictly from `ActionCycleType` (`AUTOMATIC_CYCLING`, `MANUAL_CYCLING`, `NON_CYCLING`) + `FeedMechanismType` + `FireControlCapability` + `WeaponState` + `WeaponProfile`.
- **Three Action States strictly:** `FORWARD`, `CYCLING`, `BACK`. No open/closed-bolt taxonomy, no `CYCLE_COMPLETE` state.
- **Chamber Invariant:** `chambered === false` iff `chamberedAmmunition === null`.
- **Trigger vs. Firing Events:** `PRIMARY_PRESSED` initiates trigger activation once. In `FULL_AUTO`, holding primary continues firing on cycle readiness without re-triggering the trigger-pull event.
- **Modifier Caching (Mandatory):**
  - `BaseWeapon` maintains `cachedModifiers: CachedWeaponModifiers` and `modifierCacheRevision`.
  - Recalculate ONLY when weapon, barrel override, muzzle device, or active sight changes. NEVER recompute inside `fire()`.
- **Milestone-Driven Manipulations & Interruption:**
  - `ManipulationRunner` advances with `dt`, exposes `phaseProgress` in `[0, 1]` for schematic primitive interpolation, and invokes `weapon.onMechanicalMilestone(milestone)`.
  - `INTERRUPT_HOLSTER` cancels the active runner immediately while retaining all already-committed authoritative state (e.g., `insertedMagazine === null`).
  - `ManualWeaponManipulation` (`OFF` vs `ON`) controls whether `MANUAL_CYCLING` auto-cycles after firing and whether interrupted reloads auto-resume on `EQUIP`.
- **Derived Kinetic Energy:** Never store KE on `Ammunition`. Always compute $KE = \frac{1}{2} m v^2$ at launch and impact.
- **Decoupled Recoil Output:** Compute `muzzleClimb`, `horizontalRecoil`, and `cameraShake` at firing with bounded shot-to-shot variation (`±8%`). Never couple recoil math to camera presentation.
- **Seeded PRNG (`Mulberry32`):** All dispersion, velocity SD, and recoil variation draw from a seedable PRNG (`dispersionSeed`) for 100% reproducible tests and A/B comparisons.

### 3.3 Physical Bore-Angle Convergence & MIL Zeroing
- **Shared `240 Hz` RK2 Step Function:** `ZeroSolver.ts`, `ProjectileSystem.ts`, and `DopeCalculator.ts` MUST call the exact same RK2 midpoint physics step so zeroing, live flight, and DOPE readouts match down to sub-millimeter precision.
- **Zero Solver:** Solves $(\theta_{\text{base}}, \psi_{\text{base}})$ with zero wind, zero dispersion, and zero velocity SD until the trajectory crosses $z = -D_{\text{zero}}$ within `0.0001 m` (`0.1 mm`) of `(0, 0)`.
- **Three Zeroing Modes (`OpticProfile.zeroingMode`):**
  1. `FIXED`: Locked to `baseZeroDistanceMeters`.
  2. `STEPPED_METERS`: Cycles across `steppedDistancesMeters` (e.g. `[100, 200, 300, 400, 500]`), updating $(\theta_{\text{base}}, \psi_{\text{base}})$.
  3. `ANGULAR_MIL`: Uses solved $(\theta_{\text{base}}, \psi_{\text{base}})$ at `baseZeroDistanceMeters` (`100 m`) plus integer `0.1 MIL` turret clicks:
     $$\theta_{\text{bore}} = \theta_{\text{base}} + (\text{elevationClicks} \times 0.0001)$$
     $$\psi_{\text{bore}} = \psi_{\text{base}} + (\text{windageClicks} \times 0.0001)$$
     - `+elevationClicks` (UP) raises POI (`+Y`); `+windageClicks` (RIGHT) shifts POI right (`+X`). Clamped to optic travel limits.
- **Natural Suppressor POI Shift (No Silent Re-Zeroing):**
  - Each mounted `SightSocketInstance` retains its Arsenal-established `zeroedBaseAngles`.
  - Attaching/detaching a field suppressor updates `cachedModifiers.velocityDeltaMs` and `cachedModifiers.harmonicPoiShiftMil` WITHOUT modifying `zeroedBaseAngles`.
  - Launch angles incorporate harmonic shift and per-projectile 2D Gaussian dispersion at muzzle exit only:
    $$\theta_{\text{launch}} = \theta_{\text{bore}} + (\text{harmonicPoiShiftMil.y} \times 0.001) + \delta_y$$
    $$\psi_{\text{launch}} = \psi_{\text{bore}} + (\text{harmonicPoiShiftMil.x} \times 0.001) + \delta_x$$
  - Provide an explicit `"Zero Optic to Current Loadout (Arsenal)"` action that re-solves `zeroedBaseAngles` with current muzzle velocity and harmonic POI shift, resetting clicks to `0 / 0`.

### 3.4 Projectile System (`240 Hz` Stepped Raycasts)
- Fixed timestep `dt = 1 / 240`. Never use hitscan.
- Velocity calculation at launch:
  - Baseline = `subsonicOverrideMs !== null ? subsonicOverrideMs : (ammo.referenceVelocityMs + (effectiveBarrelLengthMm - ammo.referenceBarrelLengthMm) * ammo.velocityPerMmDelta)`
  - Add `cachedModifiers.velocityDeltaMs` + Gaussian velocity SD (0 when deterministic mode is enabled).
- Per step:
  - If `simplifiedNoWind === true`, $\vec{v}_{\text{wind}} = (0, 0, 0)$.
  - $\vec{v}_{\text{rel}} = \vec{v} - \vec{v}_{\text{wind}}$
  - $\vec{a} = (0, -9.81, 0) - k \, |\vec{v}_{\text{rel}}| \, \vec{v}_{\text{rel}}$
  - Advance via RK2 midpoint and intersect segment `[prevPos, nextPos]` against the target calibration board plane (`z = -targetDistanceMeters`) and ground (`y = 0`).
  - Terminate on board/ground hit, distance `> 5000 m`, or derived `KE < 5 J`.
- **Deterministic Test Mode (`deterministicZeroDispersion`):** Forces angular dispersion and velocity SD to `0` for clean zeroing, HOB, turret click, windage, and suppressor POI verification.

---

## 4. Three Representative Presets (`src/sim/presets.ts`)

Use these exact physical constants (do not substitute other calibres or invent stored KE fields):

1. **Carbine 5.56** — `AUTOMATIC_CYCLING` | `SELECT_FIRE` | `DETACHABLE_MAG` (30 rd) | `368 mm` barrel | `3.1 kg` | `holdOpenOnEmpty: true` | `cyclicRpm: 750`
   - Calibre `5.56×45mm`: `projectileMassKg: 0.00402`, `referenceVelocityMs: 915`, `referenceBarrelLengthMm: 508`, `velocityPerMmDelta: 0.65`, `velocitySdMs: 4.5`, `projectileCount: 1`, `baselineDispersionMil: 0.22`, `dragCoefficientK: 0.00145`, `baselineMuzzleClimb: 1.0`, `baselineCameraShake: 0.8`
   - Primary Sight: **LPVO 1–8x MIL** (`ANGULAR_MIL`, 100 m base zero, HOB `0.068 m`, Lat `0 m`, Forward `0.50 m`, Travel Elev `[-2, +15]` / Wind `[-8, +8]` MIL)
   - Secondary Sight: **Offset 45° Red Dot** (`FIXED`, 50 m zero, HOB `0.048 m`, Lat `+0.032 m`, Forward `0.50 m`)

2. **Bolt Rifle .338 LM** — `MANUAL_CYCLING` | `SEMI` | `INTERNAL_MAG` (5 rd) | `686 mm` barrel | `6.2 kg` | `holdOpenOnEmpty: false`
   - Calibre `.338 Lapua Magnum` (250 gr Match): `projectileMassKg: 0.0162`, `referenceVelocityMs: 900`, `referenceBarrelLengthMm: 686`, `velocityPerMmDelta: 0.45`, `velocitySdMs: 3.0`, `projectileCount: 1`, `baselineDispersionMil: 0.08`, `dragCoefficientK: 0.00050`, `baselineMuzzleClimb: 2.8`, `baselineCameraShake: 2.2`
   - Primary Sight: **Precision 4–16x MIL** (`ANGULAR_MIL`, 100 m base zero, HOB `0.052 m`, Lat `0 m`, Forward `0.68 m`, Travel Elev `[-2, +25]` / Wind `[-10, +10]` MIL)
   - Secondary Sight: **Tangent Irons** (`STEPPED_METERS` `[100, 200, 300, 400, 500]`, HOB `0.042 m`, Lat `0 m`, Forward `0.68 m`)

3. **Double-Barrel 12ga** — `NON_CYCLING` | `SEMI` | `BREAK_OPEN` (2 chambers) | `711 mm` barrel | `3.3 kg` | `holdOpenOnEmpty: false`
   - Calibre `12ga 00 Buck` (8 pellets): `projectileMassKg: 0.00349`, `referenceVelocityMs: 404`, `referenceBarrelLengthMm: 508`, `velocityPerMmDelta: 0.10`, `velocitySdMs: 6.0`, `projectileCount: 8`, `baselineDispersionMil: 4.5`, `dragCoefficientK: 0.00420`, `baselineMuzzleClimb: 2.4`, `baselineCameraShake: 1.9`
   - Primary Sight: **Bead Sight** (`FIXED`, 35 m zero, HOB `0.022 m`, Lat `0 m`, Forward `0.68 m`)

### Muzzle Devices (Dropdown)
- **None:** `velocityDeltaMs: 0`, `harmonicPoiShiftMil: { x: 0, y: 0 }`, all multipliers `1.0`
- **Suppressor:** `velocityDeltaMs: +12` (realistic freebore boost), `harmonicPoiShiftMil: { x: +0.25, y: -0.45 }`, `dispersionMultiplier: 0.95`, `muzzleClimbMultiplier: 0.80`, `horizontalRecoilMultiplier: 0.85`, `cameraShakeMultiplier: 0.70`, `soundSignatureMultiplier: 0.25`
- **Muzzle Brake:** `velocityDeltaMs: 0`, `harmonicPoiShiftMil: { x: 0, y: +0.10 }`, `dispersionMultiplier: 1.0`, `muzzleClimbMultiplier: 0.55`, `horizontalRecoilMultiplier: 0.75`, `cameraShakeMultiplier: 1.25`, `soundSignatureMultiplier: 1.35`

---

## 5. Procedural Schematic Visuals & Responsive UI (Pass 2)

### 5.1 Procedural Schematic Gun Rig (`SchematicGunView.ts`)
Flat-shaded Three.js primitives driven directly by `WeaponState` and `ManipulationRunner` progress—zero external `.glb` files:
- **Receiver & Barrel:** Dark-gray receiver box + barrel cylinder whose length updates with barrel-length override; suppressor/brake adds a distinct cylinder at the tip.
- **Moving Color-Coded Bolt Box:** Slides smoothly rearward/forward during `CYCLE_ACTION` and shifts color by authoritative `ActionState` (**Green** = `FORWARD`, **Amber** = `CYCLING`, **Red** = `BACK`).
- **Brass Chamber Cylinder:** Bright brass cylinder visible inside the open ejection port / breech whenever `chambered === true`; disappears immediately on fire and reappears when chambered. (Double-barrel displays 2 side-by-side brass cylinders tilting open when `breakOpenState === true`.)
- **Detachable Magazine Box:** Drops downward and hides on `MAGAZINE_REMOVED` (staying visibly absent if interrupted/holstered), snaps back on `MAGAZINE_INSERTED`.
- **LOS vs. Bore Lasers (Toggleable):** Thin **cyan line** along optic LOS `(0, 0, 0 -> 0, 0, -Z)` and thin **magenta line** along the physical pitched bore vector from the muzzle.

### 5.2 Optic Viewport, FFP MIL Reticle & Calibration Board
- **Two Camera Modes:** `Optic LOS View` (default) and `Bench 3/4 View` (focused on the schematic gun + lasers).
- **Exact FFP SVG Reticle (`ReticleOverlay.ts`):** Vertical FOV $\text{vFOV} = 2\arctan(\tan(\text{baseVFov}/2)/\text{zoom})$. Draw every $m$-MIL tick at exact perspective pixel offset using the canvas's actual `clientHeight`:
  $$\Delta p(m) = \frac{H}{2} \cdot \frac{\tan(m \cdot 0.001)}{\tan(\text{vFOV} / 2)}$$
- **Metric Target Calibration Board:** High-contrast white flat plane at `z = -targetDistanceMeters` with `10 cm` minor grid lines (`1.0 MIL` at `100 m`, `0.2 MIL` at `500 m`) and `50 cm` major grid lines, red impact dots, and a green predicted-POA marker.
- **Velocity-Colored Trajectory Arcs:** Persistent thin 3D line strips for fired rounds + 3 simple animated wind pennant triangles at `50 m`, `250 m`, and `500 m`.

### 5.3 Instrumentation & Mobile + Desktop Layout (`WorkbenchUI.ts`)
- **Action Bar:** `Fire (Hold)`, `Manipulate / Cycle`, `Reload`, `Toggle Fire Mode`, `Switch Sight`, `Interrupt / Holster`, `Equip`, `Fire 10-Round Group`, `Clear Impacts`.
- **Turret & Zeroing Panel:** `[-1.0] [-0.1] [+0.1] [+1.0]` MIL Elevation & Windage buttons (or Step selector for `STEPPED_METERS`), `Return to Zero`, `Zero Optic to Current Loadout (Arsenal)`.
- **`lil-gui` Sliders/Toggles:** Weapon preset, Zoom, Target Distance (`10–800 m`), Barrel Length override, Muzzle Device, Subsonic (`315 m/s`) toggle, `Manual Weapon Manipulation`, `Simplified Ballistics (No Wind)`, Wind Speed & Azimuth, `Deterministic Mode (0 Dispersion)`, Seed input, Time Scale (`0.05x–1.0x`), LOS/Bore Lasers toggle, Camera Mode toggle.
- **Telemetry Strip:** Live `ActionState`, Chamber/Mag count, `modifierCacheRevision`, 3 recoil meters (`Climb`, `Horiz`, `Shake`), scrolling milestone event log, last impact (`ΔX/ΔY` in `cm` & `MIL`, ToF, Impact Vel, Impact KE), live **DOPE Table** (`25–800 m`), and 10-round group **Extreme Spread (`MIL`/`MOA`) + Mean Radius (`cm`)**.
- **Mobile & iOS Safari Requirements (Mandatory):**
  - Use `height: 100dvh`, `overflow: hidden`, and `env(safe-area-inset-top)` / `env(safe-area-inset-bottom)` HUD padding (`viewport-fit=cover` in `index.html`) so Safari bars and Home Screen web-app notches never clip controls.
  - Bind `Fire (Hold)` and turret clickers to **Pointer Events** (`pointerdown`, `pointerup`, `pointercancel`, `pointerleave`) with CSS `touch-action: none` and `user-select: none` so holding full-auto never selects text or gets stuck.
  - Cap renderer pixel ratio: `renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))`.
  - Recalculate camera aspect and SVG reticle projection on both `resize` and `orientationchange` using the canvas container's live `clientWidth` / `clientHeight`.
  - On narrow screens (`< 768px`): start `lil-gui` closed (`gui.close()`), place the DOPE table and Event Log behind compact toggle buttons (`[Settings]`, `[DOPE]`, `[Log]`) so the optic viewport keeps at least 60% of the screen, and keep primary action + `±0.1 MIL` turret buttons at least `44px` tall in a pinned thumb bar.

---

## 6. Automated Verification Suite (`npm run verify-sim`)
Pass 1 MUST pass all 7 assertion groups in `src/sim/verify.ts` before starting Pass 2:
1. **3-Weapon Lifecycle:** Carbine 5.56, Bolt Rifle .338 LM, and Double-Barrel 12ga fire, cycle, reload, and respect empty-chamber rules with zero category branching (Double-Barrel spawns 8 projectiles per trigger pull).
2. **Hold-Open & Reload Interruption:** Carbine locks `BACK` when firing the last round on an empty mag; interrupting a Carbine reload after `MAGAZINE_REMOVED` retains `insertedMagazine === null` and resumes cleanly under both `manualWeaponManipulation = false` and `true`. Bolt Rifle auto-cycles when `OFF` and waits for `MANIPULATE` when `ON`.
3. **HOB Parallax Proof:** 100 m zeroed Carbine (`68 mm` HOB, deterministic mode) hits within `±0.2 mm` of `(0, 0)` at `100 m`, and hits `-4.0 to -5.5 cm` low at `15 m` (accounting for both HOB offset and upward bore convergence pitch).
4. **MIL Turret Click Accuracy:** `.338 Lapua Magnum` Bolt Rifle (`ANGULAR_MIL`, deterministic mode) dialed `+10` elevation clicks (`+1.0 MIL`) shifts POI by `+10.0 cm ± 0.15 cm` at `100 m` and `+50.0 cm ± 0.5 cm` at `500 m`; `-5` windage clicks shifts POI by `-25.0 cm ± 0.4 cm` at `500 m`.
5. **Offset Sight & Stepped Irons Proof:** Carbine `Offset 45° Red Dot` (`50 m` fixed zero, sight `32 mm` right of bore) hits within `±0.2 mm` of `(0, 0)` at `50 m` and crosses to the right of LOS (`x > 0`, approx. `+6.4 cm`) at `150 m`; Bolt Rifle `Tangent Irons` stepped to `300 m` hits within `±0.5 mm` of `(0, 0)` at `300 m`.
6. **Natural Suppressor POI Shift & Modifier Caching:** Firing 10 rounds leaves `modifierCacheRevision` unchanged; attaching the suppressor increments `modifierCacheRevision` by 1, increases muzzle velocity, and shifts POI off `(0, 0)` at `100 m` without silently re-zeroing.
7. **Seeded PRNG, Simplified Ballistics & Derived KE:** Identical `dispersionSeed` reproduces identical 10-round impact coordinates; `simplifiedNoWind = true` yields strictly `0.000 cm` lateral drift under `10 m/s` crosswind; launch and impact KE match `0.5 * m * v^2` within `1e-6 J`.

---

## 7. Two-Pass Build Plan
- **Pass 1:** Scaffold Vite + TypeScript + GitHub Pages deploy workflow, implement all of `src/sim/` + `src/sim/verify.ts`, run `npm run verify-sim`, and stop for review.
- **Pass 2:** Implement `SchematicGunView.ts`, `OpticViewport.ts`, `ReticleOverlay.ts`, and responsive Desktop + Mobile Safari `WorkbenchUI.ts`.
