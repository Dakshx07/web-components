import RAPIER from '@dimforge/rapier3d-compat';
import {
  createSeededRandom,
  pickWeightedPalette,
  STARTER_HERO_ENTRY,
  TIER_CONFIG,
} from './palette';
import type { FlowerSpec, ScaleTier } from './types';

/**
 * Invisible vertical rectangular box dimensions matching the reel's
 * final packed brick ratio (~1 : 1.74 width:height, thin depth).
 */
export const BRICK_BOUNDS = {
  halfW: 1.66,
  halfH: 2.94,
  halfD: 0.72,
} as const;

/** Fixed physics timestep for deterministic, jitter-free collisions */
const FIXED_DT = 1 / 60;

export function buildFlowerSpecs(count: number, seed = 42026): FlowerSpec[] {
  const rand = createSeededRandom(seed);
  const specs: FlowerSpec[] = [];

  // Pre-build shuffled tier list matching exact proportions
  const tierList: ScaleTier[] = ['hero']; // index 0 is always starter lime-green hero flower
  const remaining = Math.max(0, count - 1);
  const heroCount = Math.max(0, Math.round(remaining * TIER_CONFIG.hero.share));
  const mediumCount = Math.round(remaining * TIER_CONFIG.medium.share);
  const smallCount = Math.round(remaining * TIER_CONFIG.small.share);
  const budCount = Math.max(0, remaining - heroCount - mediumCount - smallCount);

  for (let i = 0; i < heroCount; i++) tierList.push('hero');
  for (let i = 0; i < mediumCount; i++) tierList.push('medium');
  for (let i = 0; i < smallCount; i++) tierList.push('small');
  for (let i = 0; i < budCount; i++) tierList.push('bud');

  // Fisher-Yates shuffle indices 1..end so small buds mix evenly with heroes
  // (slightly bias buds slightly later so they fill gaps inside the brick)
  for (let i = tierList.length - 1; i > 1; i--) {
    const j = 1 + Math.floor(rand() * i);
    const tmp = tierList[i];
    tierList[i] = tierList[j];
    tierList[j] = tmp;
  }

  for (let i = 0; i < count; i++) {
    if (i === 0) {
      // Exact opening frame: single lime-green 4-petal flower floating dead-center
      specs.push({
        index: 0,
        petals: 4,
        tier: 'hero',
        radius: 0.44,
        thickness: 0.44 * 0.44,
        petalColor: STARTER_HERO_ENTRY.petal,
        centerColor: STARTER_HERO_ENTRY.centers[0],
        spawnTime: 0,
        spawnPos: [0, 0.05, 0.12],
        spawnRot: [0.35, -0.25, 0.42],
        spawnVel: [0, 0.06, 0],
        spawnAngVel: [0.22, 0.35, -0.18],
        faceFrontBias: 0.75,
        phase: 0,
      });
      continue;
    }

    const tier = tierList[i] ?? 'medium';
    const tierCfg = TIER_CONFIG[tier];
    const radius =
      tierCfg.radiusMin + rand() * (tierCfg.radiusMax - tierCfg.radiusMin);
    const thickness = radius * tierCfg.thicknessRatio;

    const palette = pickWeightedPalette(rand);
    const centerColor =
      palette.centers[Math.floor(rand() * palette.centers.length)];

    // Roughly 45% 4-petal, 55% 5-petal matching the reel variety
    const petals: 4 | 5 = rand() < 0.44 ? 4 : 5;

    // Exponential-feeling "popcorn chain reaction" timing:
    // Slow hero start (1 -> 8 -> 20) -> rapid accelerating burst -> filler trickle
    const u = i / Math.max(1, count - 1);
    const baseSpawn = 0.62 + Math.pow(u, 0.46) * 5.95;
    const jitter = (rand() - 0.5) * (u < 0.12 ? 0.08 : 0.14);
    const budExtra = tier === 'bud' ? 0.35 + rand() * 0.45 : 0;
    const spawnTime = Math.min(7.55, Math.max(0.62, baseSpawn + jitter + budExtra));

    // Initial fallback position near center; actual spawn position will bud
    // directly out of an existing flower's live position in spawnFlower().
    const jitterX = (rand() - 0.5) * 0.4;
    const jitterY = (rand() - 0.5) * 0.4;
    const jitterZ = (rand() - 0.5) * 0.25;

    specs.push({
      index: i,
      petals,
      tier,
      radius,
      thickness,
      petalColor: palette.petal,
      centerColor,
      spawnTime,
      spawnPos: [jitterX, jitterY, jitterZ],
      spawnRot: [
        (rand() - 0.5) * Math.PI * 1.8,
        (rand() - 0.5) * Math.PI * 1.8,
        rand() * Math.PI * 2,
      ],
      spawnVel: [
        (rand() - 0.5) * 2.8,
        (rand() - 0.5) * 2.6 + 0.4,
        (rand() - 0.5) * 1.2,
      ],
      spawnAngVel: [
        (rand() - 0.5) * 5.8,
        (rand() - 0.5) * 5.8,
        (rand() - 0.5) * 4.2,
      ],
      // Camera-facing bias for front-row flowers (so cute domed pistils dominate
      // the brick face like the reel, while tilted/side-wall flowers show crisp backs).
      faceFrontBias: rand() < 0.72 ? 0.55 + rand() * 0.45 : 0,
      phase: rand() * Math.PI * 2,
    });
  }

  return specs;
}

export interface FlowerBodyState {
  spec: FlowerSpec;
  body: RAPIER.RigidBody | null;
  spawned: boolean;
  /** Visual spring-animated scale multiplier */
  scale: number;
  /** Timestamp when a baby last split out of this flower (for recoil pulse) */
  lastSplitTime: number;
  /** Raw physics target transform */
  targetPos: { x: number; y: number; z: number };
  targetQuat: { x: number; y: number; z: number; w: number };
  /** Smoothly interpolated render transform (eliminates frame micro-jitter) */
  position: { x: number; y: number; z: number };
  quaternion: { x: number; y: number; z: number; w: number };
}

/** Silky explosive spring pop-in curve with smooth settle */
function springPopScale(age: number): number {
  if (age <= 0) return 0;
  if (age >= 0.82) return 1;
  // Punchy yet velvety overshoot: ~1.30× peak around 0.14s, glides into 1.0
  const omega = 19.5;
  const zeta = 0.34;
  const decay = Math.exp(-zeta * omega * age);
  const damped = omega * Math.sqrt(1 - zeta * zeta);
  return (
    1 -
    decay *
      (Math.cos(damped * age) +
        (zeta / Math.sqrt(1 - zeta * zeta)) * Math.sin(damped * age))
  );
}

/** Smooth recoil pop when a child flower splits right out of this parent */
function parentSplitPulse(sinceSplit: number): number {
  if (sinceSplit < 0 || sinceSplit > 0.42) return 1;
  const t = sinceSplit / 0.42;
  return 1 + Math.sin(t * Math.PI) * 0.15 * (1 - t);
}

function smoothSlerpQuat(
  out: { x: number; y: number; z: number; w: number },
  target: { x: number; y: number; z: number; w: number },
  alpha: number
): void {
  let dot = out.x * target.x + out.y * target.y + out.z * target.z + out.w * target.w;
  let tx = target.x;
  let ty = target.y;
  let tz = target.z;
  let tw = target.w;
  if (dot < 0) {
    dot = -dot;
    tx = -tx;
    ty = -ty;
    tz = -tz;
    tw = -tw;
  }
  out.x += (tx - out.x) * alpha;
  out.y += (ty - out.y) * alpha;
  out.z += (tz - out.z) * alpha;
  out.w += (tw - out.w) * alpha;
  const len = Math.hypot(out.x, out.y, out.z, out.w) || 1;
  out.x /= len;
  out.y /= len;
  out.z /= len;
  out.w /= len;
}

function easeInOutCubic(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

let rapierInitPromise: Promise<void> | null = null;

export function initRapier(): Promise<void> {
  if (!rapierInitPromise) {
    rapierInitPromise = RAPIER.init();
  }
  return rapierInitPromise;
}

export class CompressedSpringSimulation {
  readonly specs: FlowerSpec[];
  readonly states: FlowerBodyState[];

  private world: RAPIER.World;
  private wallBodies: Array<{
    body: RAPIER.RigidBody;
    axis: 'x' | 'y' | 'z';
    sign: number;
  }> = [];
  private spawnedIndices: number[] = [];
  private wallThickness = 0.45;
  private accumulator = 0;
  private elapsed = 0;
  private wallHalfW: number = BRICK_BOUNDS.halfW;
  private wallHalfH: number = BRICK_BOUNDS.halfH;
  private wallHalfD: number = BRICK_BOUNDS.halfD;
  private pointer = { active: false, x: 0, y: 0 };
  private rand: () => number;
  private cycleDuration: number;

  constructor(specs: FlowerSpec[], cycleDuration = 11.5) {
    this.specs = specs;
    this.cycleDuration = cycleDuration;
    this.rand = createSeededRandom(specs.length * 1337 + 77);
    // Zero gravity for the underwater popcorn buoyancy feel
    this.world = new RAPIER.World({ x: 0, y: 0, z: 0 });
    this.createBoundingWalls();

    this.states = specs.map((spec) => ({
      spec,
      body: null,
      spawned: false,
      scale: 0,
      lastSplitTime: -10,
      targetPos: {
        x: spec.spawnPos[0],
        y: spec.spawnPos[1],
        z: spec.spawnPos[2],
      },
      targetQuat: { x: 0, y: 0, z: 0, w: 1 },
      position: {
        x: spec.spawnPos[0],
        y: spec.spawnPos[1],
        z: spec.spawnPos[2],
      },
      quaternion: { x: 0, y: 0, z: 0, w: 1 },
    }));
  }

  private createBoundingWalls(): void {
    const t = this.wallThickness;
    const { halfW, halfH, halfD } = BRICK_BOUNDS;
    const walls: Array<{
      axis: 'x' | 'y' | 'z';
      sign: number;
      pos: [number, number, number];
      size: [number, number, number];
    }> = [
      // Left & Right
      { axis: 'x', sign: -1, pos: [-(halfW * 1.18 + t), 0, 0], size: [t, halfH + 3, halfD + 3] },
      { axis: 'x', sign: 1, pos: [halfW * 1.18 + t, 0, 0], size: [t, halfH + 3, halfD + 3] },
      // Top & Bottom
      { axis: 'y', sign: 1, pos: [0, halfH * 1.14 + t, 0], size: [halfW + 3, t, halfD + 3] },
      { axis: 'y', sign: -1, pos: [0, -(halfH * 1.14 + t), 0], size: [halfW + 3, t, halfD + 3] },
      // Front & Back (creates the crisp flat brick face!)
      { axis: 'z', sign: 1, pos: [0, 0, halfD * 1.25 + t], size: [halfW + 3, halfH + 3, t] },
      { axis: 'z', sign: -1, pos: [0, 0, -(halfD * 1.25 + t)], size: [halfW + 3, halfH + 3, t] },
    ];

    this.wallBodies = [];
    for (const wall of walls) {
      const desc = RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(
        wall.pos[0],
        wall.pos[1],
        wall.pos[2]
      );
      const body = this.world.createRigidBody(desc);
      const col = RAPIER.ColliderDesc.cuboid(
        wall.size[0],
        wall.size[1],
        wall.size[2]
      )
        .setFriction(0.38)
        .setRestitution(0.12);
      this.world.createCollider(col, body);
      this.wallBodies.push({ body, axis: wall.axis, sign: wall.sign });
    }
  }

  /** Physically squeezes the 6 invisible walls inward into the crisp rectangular brick */
  private updateCompressedWalls(): void {
    const t = this.elapsed;
    // Stay looser during early bubbling, then compress tightly between 3.6s -> 8.2s
    const squeeze = easeInOutCubic((t - 3.6) / 4.6);
    const scaleX = 1.18 - squeeze * 0.18;
    const scaleY = 1.14 - squeeze * 0.14;
    const scaleZ = 1.25 - squeeze * 0.25;

    this.wallHalfW = BRICK_BOUNDS.halfW * scaleX;
    this.wallHalfH = BRICK_BOUNDS.halfH * scaleY;
    this.wallHalfD = BRICK_BOUNDS.halfD * scaleZ;

    const pad = this.wallThickness;
    for (const wall of this.wallBodies) {
      if (wall.axis === 'x') {
        wall.body.setNextKinematicTranslation({
          x: wall.sign * (this.wallHalfW + pad),
          y: 0,
          z: 0,
        });
      } else if (wall.axis === 'y') {
        wall.body.setNextKinematicTranslation({
          x: 0,
          y: wall.sign * (this.wallHalfH + pad),
          z: 0,
        });
      } else {
        wall.body.setNextKinematicTranslation({
          x: 0,
          y: 0,
          z: wall.sign * (this.wallHalfD + pad),
        });
      }
    }
  }

  private spawnFlower(state: FlowerBodyState): void {
    const { spec } = state;

    // Explosive mitosis spawning: each new flower physically splits OUT of
    // an existing parent flower, giving the parent an equal-and-opposite
    // recoil impulse + spin kick and sending a subtle shockwave through neighbors.
    let spawnX = spec.spawnPos[0];
    let spawnY = spec.spawnPos[1];
    let spawnZ = spec.spawnPos[2];
    let dirX = 0;
    let dirY = 1;
    let dirZ = 0;
    let parentState: FlowerBodyState | null = null;

    const clamp = (v: number, lim: number) => Math.max(-lim, Math.min(lim, v));

    if (this.spawnedIndices.length > 0) {
      const count = this.spawnedIndices.length;
      const pick =
        count < 36
          ? Math.max(0, count - 1 - Math.floor(this.rand() * Math.min(5, count)))
          : Math.floor(this.rand() * count);
      parentState = this.states[this.spawnedIndices[pick]];

      const angle = this.rand() * Math.PI * 2;
      const zSpread = (this.rand() - 0.5) * 0.9;
      const rxy = Math.sqrt(Math.max(0.05, 1 - zSpread * zSpread));
      dirX = Math.cos(angle) * rxy;
      dirY = Math.sin(angle) * rxy * 1.15;
      dirZ = zSpread * 0.7;
      const len = Math.hypot(dirX, dirY, dirZ) || 1;
      dirX /= len;
      dirY /= len;
      dirZ /= len;

      // Spawn tight right inside the parent so it visibly erupts out of it
      const offset = parentState.spec.radius * 0.24;
      spawnX = clamp(
        parentState.position.x + dirX * offset,
        this.wallHalfW - spec.radius * 0.85
      );
      spawnY = clamp(
        parentState.position.y + dirY * offset,
        this.wallHalfH - spec.radius * 0.85
      );
      spawnZ = clamp(
        parentState.position.z + dirZ * offset,
        this.wallHalfD - spec.thickness * 0.75
      );
    }

    // Convert initial Euler angles to quaternion via simple XYZ multiplication
    const [rx, ry, rz] = spec.spawnRot;
    const cx = Math.cos(rx * 0.5);
    const sx = Math.sin(rx * 0.5);
    const cy = Math.cos(ry * 0.5);
    const sy = Math.sin(ry * 0.5);
    const cz = Math.cos(rz * 0.5);
    const sz = Math.sin(rz * 0.5);

    const qx = sx * cy * cz + cx * sy * sz;
    const qy = cx * sy * cz - sx * cy * sz;
    const qz = cx * cy * sz + sx * sy * cz;
    const qw = cx * cy * cz - sx * sy * sz;

    const earlyEnergy = this.spawnedIndices.length < 48 ? 1.35 : 1.0;
    const popBurst = spec.index === 0 ? 0.08 : (3.9 + this.rand() * 2.4) * earlyEnergy;
    const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(spawnX, spawnY, spawnZ)
      .setRotation({ x: qx, y: qy, z: qz, w: qw })
      .setLinvel(
        spec.index === 0 ? 0 : dirX * popBurst + spec.spawnVel[0] * 0.28,
        spec.index === 0 ? 0.08 : dirY * popBurst + spec.spawnVel[1] * 0.28,
        spec.index === 0 ? 0 : dirZ * popBurst * 0.72
      )
      .setAngvel({
        x: spec.spawnAngVel[0] * 1.2,
        y: spec.spawnAngVel[1] * 1.2,
        z: spec.spawnAngVel[2] * 1.2,
      })
      .setLinearDamping(1.3)
      .setAngularDamping(1.55);

    const body = this.world.createRigidBody(bodyDesc);

    // Tighter rounded disk collider lets petals overlap slightly like the packed brick
    const colRadius = spec.radius * 0.72;
    const colHalfHeight = Math.max(0.055, spec.thickness * 0.45);
    const colDesc = RAPIER.ColliderDesc.roundCylinder(
      colHalfHeight,
      colRadius,
      Math.min(0.048, colHalfHeight * 0.45)
    )
      .setRotation({ x: Math.SQRT1_2, y: 0, z: 0, w: Math.SQRT1_2 })
      .setDensity(1.0)
      .setFriction(0.32)
      .setRestitution(0.18);

    this.world.createCollider(colDesc, body);
    state.body = body;
    state.spawned = true;
    state.scale = 0.001;
    state.targetPos.x = spawnX;
    state.targetPos.y = spawnY;
    state.targetPos.z = spawnZ;
    state.targetQuat.x = qx;
    state.targetQuat.y = qy;
    state.targetQuat.z = qz;
    state.targetQuat.w = qw;
    state.position.x = spawnX;
    state.position.y = spawnY;
    state.position.z = spawnZ;
    state.quaternion.x = qx;
    state.quaternion.y = qy;
    state.quaternion.z = qz;
    state.quaternion.w = qw;
    this.spawnedIndices.push(spec.index);

    // Equal-and-opposite explosive recoil on the parent flower + visual pop pulse
    if (parentState && parentState.body) {
      parentState.lastSplitTime = this.elapsed;
      const pMass = parentState.body.mass();
      const recoil = (2.8 + this.rand() * 1.6) * earlyEnergy * pMass;
      parentState.body.applyImpulse(
        {
          x: -dirX * recoil,
          y: -dirY * recoil,
          z: -dirZ * recoil * 0.55,
        },
        true
      );
      parentState.body.applyTorqueImpulse(
        {
          x: (this.rand() - 0.5) * 0.85 * pMass,
          y: (this.rand() - 0.5) * 0.85 * pMass,
          z: (this.rand() - 0.5) * 0.65 * pMass,
        },
        true
      );
    }

    // Subtle radial shockwave nudges nearby flowers so each split ripples through the cluster
    const shockRadius = 1.15;
    const shockRadiusSq = shockRadius * shockRadius;
    for (let i = 0; i < this.spawnedIndices.length - 1; i++) {
      const other = this.states[this.spawnedIndices[i]];
      if (!other.body || other === parentState) continue;
      const dx = other.position.x - spawnX;
      const dy = other.position.y - spawnY;
      const dz = other.position.z - spawnZ;
      const dSq = dx * dx + dy * dy + dz * dz;
      if (dSq > 0.001 && dSq < shockRadiusSq) {
        const d = Math.sqrt(dSq);
        const falloff = (1 - d / shockRadius) * 0.85 * earlyEnergy * other.body.mass();
        other.body.applyImpulse(
          {
            x: (dx / d) * falloff,
            y: (dy / d) * falloff,
            z: (dz / d) * falloff * 0.45,
          },
          true
        );
      }
    }
  }

  setPointer(active: boolean, x: number, y: number): void {
    this.pointer.active = active;
    this.pointer.x = x;
    this.pointer.y = y;
  }

  getElapsed(): number {
    return this.elapsed;
  }

  step(deltaSeconds: number): void {
    const dt = Math.min(deltaSeconds, 0.05);
    this.accumulator += dt;
    this.elapsed += dt;

    // Seamless staggered exit transition during the final 1.45s of each cycle:
    // outer flowers smoothly shrink away inward toward the center while the
    // lime-green hero flower gently breathes & stays ready for the next loop!
    const exitStart = this.cycleDuration - 1.45;
    const inExit = this.elapsed >= exitStart;

    // Spawn scheduled flowers
    for (const state of this.states) {
      if (!state.spawned && !inExit && this.elapsed >= state.spec.spawnTime) {
        this.spawnFlower(state);
      }
      if (state.spawned) {
        const age = this.elapsed - state.spec.spawnTime;
        const pulse = parentSplitPulse(this.elapsed - state.lastSplitTime);
        // Subtle alive breathing wave once the brick settles
        const breath =
          this.elapsed > 7.8
            ? 1 + Math.sin(this.elapsed * 2.1 + state.spec.phase) * 0.018
            : 1;
        let targetScale = springPopScale(age) * pulse * breath;

        if (inExit && state.spec.index > 0) {
          const distNorm = Math.min(
            1,
            Math.hypot(
              state.position.x / BRICK_BOUNDS.halfW,
              state.position.y / BRICK_BOUNDS.halfH
            ) / 1.35
          );
          // Outer edge flowers dissolve first, sweeping smoothly inward
          const flowerDelay = (1 - distNorm) * 0.58;
          const localExit = Math.max(
            0,
            Math.min(1, (this.elapsed - exitStart - flowerDelay) / 0.72)
          );
          const eased = 1 - easeInOutCubic(localExit);
          targetScale *= eased;
        }

        // Smooth scale damping prevents harsh jumps between frames
        const sAlpha = 1 - Math.exp(-24 * dt);
        state.scale += (targetScale - state.scale) * sAlpha;
        if (Math.abs(targetScale - state.scale) < 0.002) {
          state.scale = targetScale;
        }
      }
    }

    // Run fixed-step Rapier updates with buoyant swirling, dynamic wall squeeze, & brick-packing forces
    let substeps = 0;
    while (this.accumulator >= FIXED_DT && substeps < 3) {
      this.updateCompressedWalls();
      this.applyForces();
      this.world.step();
      this.accumulator -= FIXED_DT;
      substeps++;
    }

    // Smoothly interpolate visual transforms from physics targets (silky 60/120fps motion!)
    const posAlpha = 1 - Math.exp(-26 * dt);
    const rotAlpha = 1 - Math.exp(-22 * dt);
    for (const state of this.states) {
      if (!state.body) continue;
      const t = state.body.translation();
      const r = state.body.rotation();
      state.targetPos.x = t.x;
      state.targetPos.y = t.y;
      state.targetPos.z = t.z;
      state.targetQuat.x = r.x;
      state.targetQuat.y = r.y;
      state.targetQuat.z = r.z;
      state.targetQuat.w = r.w;

      // Gently pull the starter lime-green hero flower back toward center during exit transition
      const goalX =
        inExit && state.spec.index === 0 ? 0 : state.targetPos.x;
      const goalY =
        inExit && state.spec.index === 0 ? 0.05 : state.targetPos.y;
      const goalZ =
        inExit && state.spec.index === 0 ? 0.12 : state.targetPos.z;

      state.position.x += (goalX - state.position.x) * posAlpha;
      state.position.y += (goalY - state.position.y) * posAlpha;
      state.position.z += (goalZ - state.position.z) * posAlpha;
      smoothSlerpQuat(state.quaternion, state.targetQuat, rotAlpha);
    }
  }

  private applyForces(): void {
    const t = this.elapsed;
    // Compression ramps up cleanly as the invisible box squeezes inward
    const packPhase = easeInOutCubic((t - 3.6) / 4.8);
    const swirlFade = Math.max(0.04, 1 - easeInOutCubic((t - 5.4) / 3.2));
    // Lower early damping keeps the popcorn popping snappy & lively,
    // then stiffens sharply into a settled brick at the end.
    const dampingTarget = 1.25 + packPhase * 4.8;
    const angDampingTarget = 1.55 + packPhase * 5.2;

    for (const state of this.states) {
      const body = state.body;
      if (!body) continue;

      const pos = body.translation();
      const rot = body.rotation();
      const { spec } = state;

      body.setLinearDamping(dampingTarget);
      body.setAngularDamping(angDampingTarget);

      // Lively buoyant curl/swirl drift (popcorn popping underwater)
      const fx =
        (Math.sin(pos.y * 1.15 + t * 1.9 + spec.phase) * 1.05 +
          Math.cos(pos.z * 2.0 - t * 1.25) * 0.45) *
        swirlFade;
      const fy =
        (Math.cos(pos.x * 1.25 + t * 1.65 + spec.phase) * 0.92 +
          Math.sin(t * 0.95 + spec.phase) * 0.35) *
        swirlFade;
      const fz =
        Math.sin(pos.x * 1.45 + pos.y * 0.9 + t * 1.3) * 0.52 * swirlFade;

      // Zero Math.sign splitting! Pure continuous center-outward popcorn physics:
      // gentle cohesion while small keeps the opening cluster connected, then
      // smooth collision pressure + moving walls pack the ENTIRE rectangular brick
      // seamlessly with zero horizontal/vertical gaps.
      const earlyCohesion = (1 - packPhase) * 0.06;
      const cx = -pos.x * earlyCohesion;
      const cy = -pos.y * (earlyCohesion * 0.75);
      const cz = -pos.z * (0.20 + packPhase * 0.25);

      // Subtle continuous buoyancy — no sign flips, no quadrants
      const ex = 0;
      const ey = 0;

      let px = 0;
      let py = 0;
      let pz = 0;

      // Optional gentle pointer repulsion field inside the brick
      if (this.pointer.active) {
        const dx = pos.x - this.pointer.x;
        const dy = pos.y - this.pointer.y;
        const distSq = dx * dx + dy * dy;
        const influence = 1.45;
        if (distSq < influence * influence && distSq > 0.0001) {
          const dist = Math.sqrt(distSq);
          const falloff = (1 - dist / influence) * 2.6;
          px = (dx / dist) * falloff;
          py = (dy / dist) * falloff;
          pz = 0.45 * falloff;
        }
      }

      const mass = body.mass();
      body.applyImpulse(
        {
          x: (fx * 0.32 + cx + ex + px) * FIXED_DT * mass,
          y: (fy * 0.32 + cy + ey + py) * FIXED_DT * mass,
          z: (fz * 0.22 + cz + pz) * FIXED_DT * mass,
        },
        true
      );

      // Delay front-facing bias so early flowers tumble freely in full 3D.
      // Orient biased flowers toward +Z (camera) so domed pistils shine on the front face.
      if (spec.faceFrontBias > 0 && t > 2.0) {
        const zx = 2 * (rot.x * rot.z + rot.w * rot.y);
        const zy = 2 * (rot.y * rot.z - rot.w * rot.x);
        const targetZ = 1;
        const tx = zy * targetZ;
        const ty = -zx * targetZ;
        const bias = spec.faceFrontBias * 0.24 * (0.3 + packPhase * 0.7);
        body.applyTorqueImpulse(
          {
            x: tx * bias * FIXED_DT * mass,
            y: ty * bias * FIXED_DT * mass,
            z: 0,
          },
          true
        );
      }
    }
  }

  dispose(): void {
    this.world.free();
  }
}
