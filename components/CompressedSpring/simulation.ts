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
  /** Visual spring-animated scale multiplier (0 → 1.18 → 1.0) */
  scale: number;
  position: { x: number; y: number; z: number };
  quaternion: { x: number; y: number; z: number; w: number };
}

/** Snappy underdamped spring pop-in curve matching Cinema 4D's elastic pop */
function springPopScale(age: number): number {
  if (age <= 0) return 0;
  if (age >= 0.72) return 1;
  // Energetic popcorn overshoot: peaks ~1.28× around 0.14s, settles crisply
  const omega = 18.5;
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

  constructor(specs: FlowerSpec[]) {
    this.specs = specs;
    this.rand = createSeededRandom(specs.length * 1337 + 77);
    // Zero gravity for the underwater popcorn buoyancy feel
    this.world = new RAPIER.World({ x: 0, y: 0, z: 0 });
    this.createBoundingWalls();

    this.states = specs.map((spec) => ({
      spec,
      body: null,
      spawned: false,
      scale: 0,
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

    // ALL flowers spawn organically from the center cluster (no 4×6 grid blocks!),
    // budding near already-spawned flowers so the volume grows continuously outward
    // from dead-center like popcorn popping inside a closed glass box.
    let spawnX = spec.spawnPos[0];
    let spawnY = spec.spawnPos[1];
    let spawnZ = spec.spawnPos[2];
    let dirX = 0;
    let dirY = 1;
    let dirZ = 0;

    const clamp = (v: number, lim: number) => Math.max(-lim, Math.min(lim, v));

    if (this.spawnedIndices.length > 0) {
      const count = this.spawnedIndices.length;
      // Early flowers chain directly off recent ones (organic winding stream).
      // Later flowers spawn near any interior flower — collision pressure pushes
      // the whole cloud smoothly outward to fill EVERY edge & corner with zero splits.
      const pick =
        count < 32
          ? Math.max(0, count - 1 - Math.floor(this.rand() * Math.min(5, count)))
          : Math.floor(this.rand() * count);
      const parent = this.states[this.spawnedIndices[pick]];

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

      const offset = (parent.spec.radius + spec.radius) * 0.45;
      spawnX = clamp(
        parent.position.x + dirX * offset,
        this.wallHalfW - spec.radius * 0.85
      );
      spawnY = clamp(
        parent.position.y + dirY * offset,
        this.wallHalfH - spec.radius * 0.85
      );
      spawnZ = clamp(
        parent.position.z + dirZ * offset,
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

    const popBurst = spec.index === 0 ? 0.08 : 2.1 + this.rand() * 1.4;
    const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(spawnX, spawnY, spawnZ)
      .setRotation({ x: qx, y: qy, z: qz, w: qw })
      .setLinvel(
        spec.index === 0 ? 0 : dirX * popBurst + spec.spawnVel[0] * 0.35,
        spec.index === 0 ? 0.08 : dirY * popBurst + spec.spawnVel[1] * 0.35,
        spec.index === 0 ? 0 : dirZ * popBurst * 0.7
      )
      .setAngvel({
        x: spec.spawnAngVel[0],
        y: spec.spawnAngVel[1],
        z: spec.spawnAngVel[2],
      })
      .setLinearDamping(1.35)
      .setAngularDamping(1.65);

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
      .setRestitution(0.16);

    this.world.createCollider(colDesc, body);
    state.body = body;
    state.spawned = true;
    state.scale = 0.001;
    state.position.x = spawnX;
    state.position.y = spawnY;
    state.position.z = spawnZ;
    this.spawnedIndices.push(spec.index);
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

    // Spawn scheduled flowers
    for (const state of this.states) {
      if (!state.spawned && this.elapsed >= state.spec.spawnTime) {
        this.spawnFlower(state);
      }
      if (state.spawned) {
        const age = this.elapsed - state.spec.spawnTime;
        state.scale = springPopScale(age);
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

    // Copy transforms into plain JS objects for fast instancing/mesh updates
    for (const state of this.states) {
      if (!state.body) continue;
      const t = state.body.translation();
      const r = state.body.rotation();
      state.position.x = t.x;
      state.position.y = t.y;
      state.position.z = t.z;
      state.quaternion.x = r.x;
      state.quaternion.y = r.y;
      state.quaternion.z = r.z;
      state.quaternion.w = r.w;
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
