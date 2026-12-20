import * as THREE from 'three';

/**
 * Procedural 4-petal and 5-petal flower geometries matching the
 * hyperthalamuscorp "Compressed Spring" Cinema 4D silhouettes:
 *
 * - Front face: plump, pillowy rounded lobes with a slight central crease
 *   and a recessed dimple that seats the protruding domed pistil sphere.
 * - Rim: thick, soft chamfered edge (not razor-thin).
 * - Back face: signature tapered diamond/pyramid underside with crisp
 *   longitudinal facets along each petal spine (clearly visible on sideways
 *   flowers pressing against the invisible walls in the reel).
 *
 * Normalized to outer radius ≈ 1.0 and total thickness ≈ 0.46 (centered at z=0).
 */

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** Polar outer contour radius for a plump, slightly squared-off rounded petal */
function petalOuterRadius(theta: number, petals: 4 | 5): number {
  const phase = theta * petals * 0.5;
  // Wide rounded lobes with clean, pinched valleys
  const raw = Math.abs(Math.cos(phase));
  const lobe = Math.pow(raw, 0.58);
  const valley = petals === 4 ? 0.40 : 0.42;
  const tip = 1.0;
  // Subtle flatness across the widest portion of each petal tip
  const puff = Math.sin(raw * Math.PI * 0.5);
  return valley + (tip - valley) * (0.65 * lobe + 0.35 * puff);
}

/**
 * Evaluates top & bottom Z coordinates at normalized polar coordinates (r ∈ [0,1], θ).
 * Origin (z=0) sits slightly below the rim plane so the center of mass matches the geometry.
 */
function sampleFlowerSurface(
  r: number,
  theta: number,
  petals: 4 | 5
): { topZ: number; bottomZ: number } {
  const phase = theta * petals * 0.5;
  const cosAbs = Math.abs(Math.cos(phase));
  const sinAbs = Math.abs(Math.sin(phase));

  // Broad rounded front pillow along each petal
  const petalRidge = Math.pow(cosAbs, 0.72);
  // Subtle crease dipping right at the petal centerline for a molded/folded feel
  const spineDimple = 1.0 - 0.09 * Math.exp(-Math.pow(sinAbs / 0.14, 2)) * smoothstep(0.18, 0.55, r);

  // Radial front profile: concave dimple for pistil -> plump dome -> rounded rim drop
  const centerCup = 0.05 + 0.22 * smoothstep(0.08, 0.54, r);
  const rimBevel = 1.0 - Math.pow(smoothstep(0.76, 1.0, r), 1.85);
  const topHeight = centerCup * (0.58 + 0.42 * petalRidge) * spineDimple * rimBevel;

  // Rim midplane thickness at r = 1.0 meets smoothly at z = rimZ
  const rimZ = 0.02;
  const topZ = rimZ + topHeight;

  // Signature faceted diamond/pyramid underside tapering back to a soft rounded apex
  // (softened near r=0 so polar vertices don't create a dark pinch dot)
  const facetBack = 0.62 + 0.38 * (1.0 - sinAbs);
  const backTaper = Math.pow(1.0 - r, 0.96) * (0.86 + 0.14 * smoothstep(0.0, 0.18, r));
  const backDepth = 0.34 * backTaper * (0.58 + 0.42 * facetBack);
  // Slight rounded shoulder near the outer edge so the rim feels chunky, not knife-sharp
  const edgeThickness = 0.09 * Math.sqrt(Math.max(0, 1.0 - r * r * 0.88));

  const bottomZ = rimZ - Math.max(backDepth, edgeThickness);

  return { topZ, bottomZ };
}

export function createFlowerPetalGeometry(petals: 4 | 5): THREE.BufferGeometry {
  const thetaSegs = petals === 4 ? 72 : 80;
  const radialSegs = 14;

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  // Ring layout:
  // Top cap: rings 0..radialSegs (center at index 0)
  // Bottom cap: rings 0..radialSegs (center at bottomOffset)
  const stride = thetaSegs + 1;

  // --- Top surface vertices ---
  for (let ir = 0; ir <= radialSegs; ir++) {
    const r = ir / radialSegs;
    for (let it = 0; it <= thetaSegs; it++) {
      const u = it / thetaSegs;
      const theta = u * Math.PI * 2;
      const outer = petalOuterRadius(theta, petals);
      const rad = r * outer;
      const x = Math.cos(theta) * rad;
      const y = Math.sin(theta) * rad;
      const { topZ } = sampleFlowerSurface(r, theta, petals);

      positions.push(x, y, topZ);
      uvs.push(x * 0.5 + 0.5, y * 0.5 + 0.5);
    }
  }

  for (let ir = 0; ir < radialSegs; ir++) {
    for (let it = 0; it < thetaSegs; it++) {
      const a = ir * stride + it;
      const b = a + 1;
      const c = (ir + 1) * stride + it;
      const d = c + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  // --- Bottom faceted surface vertices (separate vertex ring for crisp rim/facet shading) ---
  const bottomStart = positions.length / 3;
  for (let ir = 0; ir <= radialSegs; ir++) {
    const r = ir / radialSegs;
    for (let it = 0; it <= thetaSegs; it++) {
      const u = it / thetaSegs;
      const theta = u * Math.PI * 2;
      const outer = petalOuterRadius(theta, petals);
      const rad = r * outer;
      const x = Math.cos(theta) * rad;
      const y = Math.sin(theta) * rad;
      const { bottomZ } = sampleFlowerSurface(r, theta, petals);

      positions.push(x, y, bottomZ);
      uvs.push(x * 0.5 + 0.5, y * 0.5 + 0.5);
    }
  }

  for (let ir = 0; ir < radialSegs; ir++) {
    for (let it = 0; it < thetaSegs; it++) {
      const a = bottomStart + ir * stride + it;
      const b = a + 1;
      const c = bottomStart + (ir + 1) * stride + it;
      const d = c + 1;
      // Reverse winding so normals point outward (-Z)
      indices.push(a, b, c);
      indices.push(b, d, c);
    }
  }

  // --- Rim stitch connecting top outer ring to bottom outer ring ---
  const topRimStart = radialSegs * stride;
  const bottomRimStart = bottomStart + radialSegs * stride;
  for (let it = 0; it < thetaSegs; it++) {
    const ta = topRimStart + it;
    const tb = ta + 1;
    const ba = bottomRimStart + it;
    const bb = ba + 1;
    indices.push(ta, ba, tb);
    indices.push(tb, ba, bb);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();

  // Slightly center Z bounding box so rotations pivot around the visual middle
  geometry.computeBoundingBox();
  if (geometry.boundingBox) {
    const midZ = (geometry.boundingBox.min.z + geometry.boundingBox.max.z) * 0.5;
    geometry.translate(0, 0, -midZ);
  }

  return geometry;
}

/** Smooth protruding domed sphere for the flower center (pistil) */
export function createPistilGeometry(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(0.285, 24, 18);
  // Slightly domed oval cushion protruding forward from the dimple
  geo.scale(1.0, 1.0, 0.72);
  geo.translate(0, 0, 0.145);
  return geo;
}
