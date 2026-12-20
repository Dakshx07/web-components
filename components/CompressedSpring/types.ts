export type ScaleTier = 'hero' | 'medium' | 'small' | 'bud';

export interface FlowerPaletteEntry {
  id: string;
  petal: string;
  centers: readonly string[];
  weight: number;
}

export interface FlowerSpec {
  index: number;
  petals: 4 | 5;
  tier: ScaleTier;
  /** Target visual radius (outer petal tip) in world units */
  radius: number;
  /** Target visual thickness in world units */
  thickness: number;
  petalColor: string;
  centerColor: string;
  /** Scheduled spawn timestamp in seconds within the cycle */
  spawnTime: number;
  /** Initial spawn position inside the winding center stream */
  spawnPos: [number, number, number];
  /** Initial Euler angles in radians */
  spawnRot: [number, number, number];
  /** Gentle initial impulse velocity */
  spawnVel: [number, number, number];
  /** Initial angular spin */
  spawnAngVel: [number, number, number];
  /** Preferred Z-facing bias for subtle front presentation */
  faceFrontBias: number;
  /** Deterministic phase offset for micro-motion */
  phase: number;
}

export interface CompressedSpringProps {
  /** Number of flowers packed into the invisible rectangular brick */
  flowerCount?: number;
  /** Auto-start simulation on mount */
  autoPlay?: boolean;
  /** Loop the ~11s animation cycle automatically */
  loop?: boolean;
  /** Total cycle length in seconds (build + hold before reset) */
  cycleDuration?: number;
  /** Allow gentle pointer hover repulsion inside the brick */
  interactive?: boolean;
  /** Show subtle corner replay/pause pill */
  showControls?: boolean;
  /** Studio backdrop hex color */
  backgroundColor?: string;
  /** Optional className applied to outer container */
  className?: string;
}
