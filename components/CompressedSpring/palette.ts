import type { FlowerPaletteEntry, ScaleTier } from './types';

/**
 * Exact matte studio palette sampled from the hyperthalamuscorp
 * "Compressed Spring" Cinema 4D / Redshift reel frames.
 */
export const STUDIO_BG_HEX = '#F5F3F6';

export const STARTER_HERO_ENTRY: FlowerPaletteEntry = {
  id: 'lime-hero',
  petal: '#A6C95E',
  centers: ['#F29F3A'],
  weight: 1,
};

export const FLOWER_PALETTE: readonly FlowerPaletteEntry[] = [
  // Cream / off-white (strongest visual breather in the packed brick)
  {
    id: 'cream',
    petal: '#F4EEF1',
    centers: ['#F3B643', '#EB773B', '#9D7BC3', '#F3A1BC'],
    weight: 22,
  },
  // Soft blush pink
  {
    id: 'blush',
    petal: '#F6BDD4',
    centers: ['#F4C14F', '#E9729D', '#F5EFF2'],
    weight: 16,
  },
  // Bubblegum pink
  {
    id: 'bubblegum',
    petal: '#F498C0',
    centers: ['#F6CC55', '#F5EFF2', '#E56692'],
    weight: 14,
  },
  // Tangerine / coral orange
  {
    id: 'tangerine',
    petal: '#EC6D3D',
    centers: ['#F6BE42', '#F5EFF2', '#F295B0'],
    weight: 12,
  },
  // Warm apricot orange
  {
    id: 'apricot',
    petal: '#F08C4E',
    centers: ['#F6CC56', '#E55A32', '#F5EFF2'],
    weight: 8,
  },
  // Deep burnt coral (adds depth accents near edges)
  {
    id: 'burnt-coral',
    petal: '#DC4E2F',
    centers: ['#F4A03E', '#F49AC1'],
    weight: 6,
  },
  // Butter / pistachio yellow
  {
    id: 'butter-yellow',
    petal: '#E4DD8D',
    centers: ['#EE903D', '#A6C95E', '#F5EFF2'],
    weight: 10,
  },
  // Lime / spring green
  {
    id: 'lime',
    petal: '#A5C95E',
    centers: ['#F09C3B', '#E9DF7E'],
    weight: 7,
  },
  // Soft lilac / lavender
  {
    id: 'lilac',
    petal: '#BCA4DB',
    centers: ['#F4CE5E', '#F5EFF2', '#EC8D58'],
    weight: 11,
  },
  // Deeper violet accent
  {
    id: 'violet',
    petal: '#8F63BA',
    centers: ['#F5D674', '#F5EFF2'],
    weight: 6,
  },
  // Soft periwinkle blue
  {
    id: 'periwinkle',
    petal: '#BFCDE8',
    centers: ['#F5CA53', '#F5EFF2', '#EB84B0'],
    weight: 6,
  },
];

export const TIER_CONFIG: Record<
  ScaleTier,
  { radiusMin: number; radiusMax: number; thicknessRatio: number; share: number }
> = {
  hero: { radiusMin: 0.42, radiusMax: 0.49, thicknessRatio: 0.44, share: 0.19 },
  medium: { radiusMin: 0.29, radiusMax: 0.36, thicknessRatio: 0.46, share: 0.41 },
  small: { radiusMin: 0.20, radiusMax: 0.26, thicknessRatio: 0.48, share: 0.26 },
  bud: { radiusMin: 0.13, radiusMax: 0.18, thicknessRatio: 0.52, share: 0.14 },
};

/** Fast deterministic PRNG (Mulberry32) so every loop reproduces cleanly */
export function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function pickWeightedPalette(rand: () => number): FlowerPaletteEntry {
  const total = FLOWER_PALETTE.reduce((sum, entry) => sum + entry.weight, 0);
  let r = rand() * total;
  for (const entry of FLOWER_PALETTE) {
    r -= entry.weight;
    if (r <= 0) return entry;
  }
  return FLOWER_PALETTE[0];
}
