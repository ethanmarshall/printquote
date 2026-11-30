// Mesh analysis: volume, area, center of mass, validation, overhangs, support estimate,
// and orientation search. Inputs are non-indexed triangle soups in millimetres.
import type { LengthUnit, MeshAnalysis, MeshValidation, Vec3 } from '../../types';
import { computeBounds, placeOnBed, quatFromUnitVectors, transformPositions, type Quat } from './math';

export type Progress = (fraction: number, label?: string) => void;
const noop: Progress = () => undefined;

const BED_EPS = 0.2; // mm: faces this close to the plate count as resting on it
const HORIZONTAL_NZ = 0.5; // |nz| above this is treated as a top/bottom skin

interface TriStats {
  signedVolume: number;
  area: number;
  sideArea: number;
  topArea: number;
  bottomArea: number;
  bedContactArea: number;
  com: Vec3;
  degenerate: number;
}

function triangleStats(pos: Float32Array, minZ: number): TriStats {
  let vol = 0,
    area = 0,
    side = 0,
    top = 0,
    bottom = 0,
    bed = 0,
    degenerate = 0;
  let cx = 0,
    cy = 0,
    cz = 0;
  for (let i = 0; i < pos.length; i += 9) {
    const ax = pos[i],
      ay = pos[i + 1],
      az = pos[i + 2];
    const bx = pos[i + 3],
      by = pos[i + 4],
      bz = pos[i + 5];
    const qx = pos[i + 6],
      qy = pos[i + 7],
      qz = pos[i + 8];
    // signed tetra volume against origin
    const v = (ax * (by * qz - bz * qy) - ay * (bx * qz - bz * qx) + az * (bx * qy - by * qx)) / 6;
    vol += v;
    cx += (v * (ax + bx + qx)) / 4;
    cy += (v * (ay + by + qy)) / 4;
    cz += (v * (az + bz + qz)) / 4;
    const ux = bx - ax,
      uy = by - ay,
      uz = bz - az;
    const wx = qx - ax,
      wy = qy - ay,
      wz = qz - az;
    const nx = uy * wz - uz * wy;
    const ny = uz * wx - ux * wz;
    const nzr = ux * wy - uy * wx;
    const len = Math.hypot(nx, ny, nzr);
    const a = len / 2;
    if (a < 1e-10) {
      degenerate++;
      continue;
    }
    area += a;
    const nz = nzr / len;
    if (nz > HORIZONTAL_NZ) top += a * nz;
    else if (nz < -HORIZONTAL_NZ) {
      bottom += a * -nz;
      if (Math.max(az, bz, qz) - minZ < BED_EPS) bed += a * -nz;
    } else side += a;
  }
  const absV = Math.abs(vol);
  const com = absV > 1e-12 ? { x: cx / vol, y: cy / vol, z: cz / vol } : { x: 0, y: 0, z: 0 };
  return { signedVolume: vol, area, sideArea: side, topArea: top, bottomArea: bottom, bedContactArea: bed, com, degenerate };
}

/**
 * Weld coincident vertices (quantized to 1e-4 mm) using an open-addressing hash table and
 * count edge usage to find holes, non-manifold edges and inconsistent winding.
 */
export function topologyCheck(pos: Float32Array) {
  const vertCount = pos.length / 3;
  const triCount = vertCount / 3;
  let cap = 1;
  while (cap < vertCount * 2) cap <<= 1;
  const table = new Int32Array(cap).fill(-1);
  const unique = new Float64Array(vertCount * 3);
  let uniqueCount = 0;
  const remap = new Int32Array(vertCount);
  const Q = 1e4;
  for (let v = 0; v < vertCount; v++) {
    const x = Math.round(pos[v * 3] * Q),
      y = Math.round(pos[v * 3 + 1] * Q),
      z = Math.round(pos[v * 3 + 2] * Q);
    let h = (Math.imul(x | 0, 73856093) ^ Math.imul(y | 0, 19349663) ^ Math.imul(z | 0, 83492791)) & (cap - 1);
    for (;;) {
      const idx = table[h];
      if (idx === -1) {
        table[h] = uniqueCount;
        unique[uniqueCount * 3] = x;
        unique[uniqueCount * 3 + 1] = y;
        unique[uniqueCount * 3 + 2] = z;
        remap[v] = uniqueCount++;
        break;
      }
      if (unique[idx * 3] === x && unique[idx * 3 + 1] === y && unique[idx * 3 + 2] === z) {
        remap[v] = idx;
        break;
      }
      h = (h + 1) & (cap - 1);
    }
  }
  const edgeIndex = new Map<number, number>();
  const counts: number[] = [];
  const dirSum: number[] = [];
  let collapsed = 0;
  for (let t = 0; t < triCount; t++) {
    const a = remap[t * 3],
      b = remap[t * 3 + 1],
      c = remap[t * 3 + 2];
    if (a === b || b === c || a === c) {
      collapsed++;
      continue;
    }
    const pairs = [a, b, b, c, c, a];
    for (let e = 0; e < 6; e += 2) {
      const p = pairs[e],
        q = pairs[e + 1];
      const lo = p < q ? p : q;
      const hi = p < q ? q : p;
      const key = lo * uniqueCount + hi;
      let idx = edgeIndex.get(key);
      if (idx === undefined) {
        idx = counts.length;
        edgeIndex.set(key, idx);
        counts.push(0);
        dirSum.push(0);
      }
      counts[idx]++;
      dirSum[idx] += p < q ? 1 : -1;
    }
  }
  let boundary = 0,
    nonManifold = 0,
    inconsistent = 0;
  for (let i = 0; i < counts.length; i++) {
    const c = counts[i];
    if (c === 1) boundary++;
    else if (c > 2) nonManifold++;
    else if (dirSum[i] !== 0) inconsistent++;
  }
  return { boundary, nonManifold, inconsistent, collapsed, uniqueVertices: uniqueCount, edges: counts.length };
}

/** Guess the file's unit from its raw largest dimension. Returns null when mm looks right. */
export function suggestUnit(rawMaxDim: number): LengthUnit | null {
  if (!(rawMaxDim > 0)) return null;
  if (rawMaxDim < 3) return 'in';
  return null;
}

export function validateMesh(pos: Float32Array, stats: TriStats, size: Vec3, rawMaxDim: number): MeshValidation {
  const topo = topologyCheck(pos);
  const maxDim = Math.max(size.x, size.y, size.z);
  const zeroVolume = Math.abs(stats.signedVolume) < 1e-3;
  const invertedNormals = !zeroVolume && stats.signedVolume < 0;
  const scaleWarning = maxDim > 0 && maxDim < 1 ? 'tiny' : maxDim > 1500 ? 'huge' : null;
  const watertight = topo.boundary === 0 && topo.nonManifold === 0;
  const issues: string[] = [];
  if (!watertight && topo.boundary > 0) issues.push(`Not watertight: ${topo.boundary} open edge(s). Volume and price may be off.`);
  if (topo.nonManifold > 0) issues.push(`${topo.nonManifold} non-manifold edge(s) (shared by more than two faces).`);
  if (topo.inconsistent > 0) issues.push(`${topo.inconsistent} edge(s) with inconsistent face winding.`);
  if (invertedNormals) issues.push('Normals point inward (inside-out mesh). Use "Fix normals".');
  if (zeroVolume) issues.push('Mesh has zero volume (flat or open surface).');
  const degenerate = stats.degenerate + topo.collapsed;
  if (degenerate > 0) issues.push(`${degenerate} degenerate (zero-area) triangle(s).`);
  if (scaleWarning === 'tiny') issues.push('Part is under 1 mm. The file may use different units.');
  if (scaleWarning === 'huge') issues.push('Part is over 1.5 m. The file may use different units.');
  return {
    watertight,
    boundaryEdges: topo.boundary,
    nonManifoldEdges: topo.nonManifold,
    inconsistentEdges: topo.inconsistent,
    degenerateTriangles: degenerate,
    invertedNormals,
    zeroVolume,
    scaleWarning,
    suggestedUnit: suggestUnit(rawMaxDim),
    issues,
  };
}

/** Per-triangle flag: 1 where the face needs support at the given overhang angle. */
export function overhangMask(pos: Float32Array, overhangAngleDeg: number): Uint8Array {
  const triCount = pos.length / 9;
  const out = new Uint8Array(triCount);
  const limit = -Math.sin((overhangAngleDeg * Math.PI) / 180);
  let minZ = Infinity;
  for (let i = 2; i < pos.length; i += 3) if (pos[i] < minZ) minZ = pos[i];
  for (let t = 0; t < triCount; t++) {
    const i = t * 9;
    const ux = pos[i + 3] - pos[i],
      uy = pos[i + 4] - pos[i + 1],
      uz = pos[i + 5] - pos[i + 2];
    const wx = pos[i + 6] - pos[i],
      wy = pos[i + 7] - pos[i + 1],
      wz = pos[i + 8] - pos[i + 2];
    const nx = uy * wz - uz * wy,
      ny = uz * wx - ux * wz,
      nzr = ux * wy - uy * wx;
    const len = Math.hypot(nx, ny, nzr);
    if (len < 1e-12) continue;
    const nz = nzr / len;
    if (nz < limit && Math.max(pos[i + 2], pos[i + 5], pos[i + 8]) - minZ > BED_EPS) out[t] = 1;
  }
  return out;
}

/**
 * Support estimate: for every overhanging face, drop a column from its centroid to the first
 * upward-facing surface below (or the plate). Upward faces are bucketed in an XY grid so the
 * downward ray test only touches nearby triangles.
 */
export function estimateSupport(pos: Float32Array, overhangAngleDeg: number) {
  const triCount = pos.length / 9;
  const b = computeBounds(pos);
  const mask = overhangMask(pos, overhangAngleDeg);
  const grid = 96;
  const sx = Math.max(b.size.x, 1e-6) / grid;
  const sy = Math.max(b.size.y, 1e-6) / grid;
  const cellOf = (x: number, y: number) => {
    const gx = Math.min(grid - 1, Math.max(0, Math.floor((x - b.min.x) / sx)));
    const gy = Math.min(grid - 1, Math.max(0, Math.floor((y - b.min.y) / sy)));
    return gy * grid + gx;
  };
  // Bucket upward-facing triangles by the cells their XY bounding box covers.
  const buckets: number[][] = new Array(grid * grid);
  for (let t = 0; t < triCount; t++) {
    const i = t * 9;
    const ux = pos[i + 3] - pos[i],
      uy = pos[i + 4] - pos[i + 1];
    const wx = pos[i + 6] - pos[i],
      wy = pos[i + 7] - pos[i + 1];
    const nzr = ux * wy - uy * wx;
    if (nzr <= 1e-12) continue; // only faces whose normal has a positive Z component
    const x0 = Math.min(pos[i], pos[i + 3], pos[i + 6]),
      x1 = Math.max(pos[i], pos[i + 3], pos[i + 6]);
    const y0 = Math.min(pos[i + 1], pos[i + 4], pos[i + 7]),
      y1 = Math.max(pos[i + 1], pos[i + 4], pos[i + 7]);
    const gx0 = Math.max(0, Math.floor((x0 - b.min.x) / sx)),
      gx1 = Math.min(grid - 1, Math.floor((x1 - b.min.x) / sx));
    const gy0 = Math.max(0, Math.floor((y0 - b.min.y) / sy)),
      gy1 = Math.min(grid - 1, Math.floor((y1 - b.min.y) / sy));
    for (let gy = gy0; gy <= gy1; gy++) for (let gx = gx0; gx <= gx1; gx++) (buckets[gy * grid + gx] ||= []).push(t);
  }
  // Large faces are sampled on a sub-triangle grid (about 1 mm, at most 24 x 24) so a face
  // that is partly resting on geometry below and partly overhanging is measured correctly.
  const step = Math.max(0.5, Math.hypot(b.size.x, b.size.y, b.size.z) / 300);
  let overhangArea = 0;
  let supportVolume = 0;
  for (let t = 0; t < triCount; t++) {
    if (!mask[t]) continue;
    const i = t * 9;
    const ax = pos[i],
      ay = pos[i + 1],
      az = pos[i + 2];
    const ux = pos[i + 3] - ax,
      uy = pos[i + 4] - ay,
      uz = pos[i + 5] - az;
    const wx = pos[i + 6] - ax,
      wy = pos[i + 7] - ay,
      wz = pos[i + 8] - az;
    const nx = uy * wz - uz * wy,
      ny = uz * wx - ux * wz,
      nzr = ux * wy - uy * wx;
    const area = Math.hypot(nx, ny, nzr) / 2;
    const projected = Math.abs(nzr) / 2;
    const maxEdge = Math.max(Math.hypot(ux, uy, uz), Math.hypot(wx, wy, wz), Math.hypot(wx - ux, wy - uy, wz - uz));
    const n = Math.min(24, Math.max(1, Math.ceil(maxEdge / step)));
    const share = 1 / (n * n);
    const sampleAt = (s1: number, s2: number) => {
      const x = ax + ux * s1 + wx * s2;
      const y = ay + uy * s1 + wy * s2;
      const z = az + uz * s1 + wz * s2;
      let hit = b.min.z;
      const bucket = buckets[cellOf(x, y)];
      if (bucket) {
        for (const u of bucket) {
          const zz = zAtXY(pos, u * 9, x, y);
          // Upward faces at or just below the sample support it; coincident faces (touching
          // shells, internal faces) count as supported.
          if (zz !== null && zz <= z + 0.01 && zz > hit) hit = zz;
        }
      }
      const h = Math.max(0, z - hit);
      if (h > BED_EPS) {
        supportVolume += projected * share * h;
        overhangArea += area * share;
      }
    };
    // n^2 equal-area sub-triangles: "upright" and "inverted" centroids in barycentric coordinates.
    for (let a = 0; a < n; a++) {
      for (let c = 0; c < n - a; c++) {
        sampleAt((a + 1 / 3) / n, (c + 1 / 3) / n);
        if (a + c < n - 1) sampleAt((a + 2 / 3) / n, (c + 2 / 3) / n);
      }
    }
  }
  return { overhangArea, supportVolume, mask };
}

/** Z of triangle j at (x, y) if the point lies inside its XY projection. */
function zAtXY(pos: Float32Array, j: number, x: number, y: number): number | null {
  const x0 = pos[j],
    y0 = pos[j + 1],
    z0 = pos[j + 2];
  const x1 = pos[j + 3],
    y1 = pos[j + 4],
    z1 = pos[j + 5];
  const x2 = pos[j + 6],
    y2 = pos[j + 7],
    z2 = pos[j + 8];
  const d = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2);
  if (Math.abs(d) < 1e-14) return null;
  const l0 = ((y1 - y2) * (x - x2) + (x2 - x1) * (y - y2)) / d;
  const l1 = ((y2 - y0) * (x - x2) + (x0 - x2) * (y - y2)) / d;
  const l2 = 1 - l0 - l1;
  const e = -1e-6;
  if (l0 < e || l1 < e || l2 < e) return null;
  return l0 * z0 + l1 * z1 + l2 * z2;
}

/** Full analysis of an oriented mesh that already rests on the plate. */
export function analyzeMesh(pos: Float32Array, overhangAngleDeg: number, rawMaxDim: number, progress: Progress = noop): MeshAnalysis {
  progress(0.05, 'Measuring');
  const bbox = computeBounds(pos);
  const stats = triangleStats(pos, bbox.min.z);
  progress(0.3, 'Checking mesh');
  const validation = validateMesh(pos, stats, bbox.size, rawMaxDim);
  progress(0.6, 'Estimating supports');
  const sup = estimateSupport(pos, overhangAngleDeg);
  progress(0.95, 'Finishing');
  return {
    triangleCount: pos.length / 9,
    volume: Math.abs(stats.signedVolume),
    signedVolume: stats.signedVolume,
    surfaceArea: stats.area,
    sideArea: stats.sideArea,
    topArea: stats.topArea,
    bottomArea: stats.bottomArea,
    bedContactArea: stats.bedContactArea,
    overhangArea: sup.overhangArea,
    supportVolume: sup.supportVolume,
    bbox,
    centerOfMass: stats.com,
    validation,
  };
}

/** Area-weighted dominant face directions, largest first. */
export function dominantNormals(pos: Float32Array, limit = 8): Vec3[] {
  const clusters = new Map<string, { a: number; x: number; y: number; z: number }>();
  for (let i = 0; i < pos.length; i += 9) {
    const ux = pos[i + 3] - pos[i],
      uy = pos[i + 4] - pos[i + 1],
      uz = pos[i + 5] - pos[i + 2];
    const wx = pos[i + 6] - pos[i],
      wy = pos[i + 7] - pos[i + 1],
      wz = pos[i + 8] - pos[i + 2];
    const nx = uy * wz - uz * wy,
      ny = uz * wx - ux * wz,
      nz = ux * wy - uy * wx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-12) continue;
    const a = len / 2;
    const key = `${Math.round((nx / len) * 20)},${Math.round((ny / len) * 20)},${Math.round((nz / len) * 20)}`;
    const c = clusters.get(key) ?? { a: 0, x: 0, y: 0, z: 0 };
    c.a += a;
    c.x += nx / 2;
    c.y += ny / 2;
    c.z += nz / 2;
    clusters.set(key, c);
  }
  return [...clusters.values()]
    .sort((p, q) => q.a - p.a)
    .slice(0, limit)
    .map((c) => {
      const l = Math.hypot(c.x, c.y, c.z) || 1;
      return { x: c.x / l, y: c.y / l, z: c.z / l };
    });
}

const DOWN: Vec3 = { x: 0, y: 0, z: -1 };

/** Rotation that puts the largest flat face on the plate. */
export function layFlatRotation(pos: Float32Array): Quat {
  const [n] = dominantNormals(pos, 1);
  return n ? quatFromUnitVectors(n, DOWN) : [0, 0, 0, 1];
}

/**
 * Try the six axis orientations plus the largest flat faces and keep the one with the least
 * support. Orientations that do not fit the build volume are penalized heavily.
 */
export function autoOrientRotation(
  pos: Float32Array,
  overhangAngleDeg: number,
  buildVolume: Vec3 | null,
  progress: Progress = noop,
): { rotation: Quat; supportVolume: number; tried: number } {
  const axes: Vec3[] = [
    { x: 0, y: 0, z: -1 },
    { x: 0, y: 0, z: 1 },
    { x: 1, y: 0, z: 0 },
    { x: -1, y: 0, z: 0 },
    { x: 0, y: 1, z: 0 },
    { x: 0, y: -1, z: 0 },
  ];
  const candidates = [...axes, ...dominantNormals(pos, 8)];
  // Decimate very large meshes for the search; the final analysis still uses every face.
  const stride = Math.max(1, Math.floor(pos.length / 9 / 150_000));
  const sample = stride === 1 ? pos : decimate(pos, stride);
  let best: { rotation: Quat; score: number; supportVolume: number } | null = null;
  candidates.forEach((d, idx) => {
    const q = quatFromUnitVectors(d, DOWN);
    const p = placeOnBed(transformPositions(sample, q));
    const b = computeBounds(p);
    const sup = estimateSupport(p, overhangAngleDeg);
    const bed = triangleStats(p, 0).bedContactArea;
    let score = sup.supportVolume * stride + 2 * sup.overhangArea * stride - 3 * bed * stride + (0.02 * b.size.z * b.size.x * b.size.y) / 100;
    if (buildVolume) {
      const fits =
        b.size.z <= buildVolume.z && ((b.size.x <= buildVolume.x && b.size.y <= buildVolume.y) || (b.size.y <= buildVolume.x && b.size.x <= buildVolume.y));
      if (!fits) score += 1e12;
    }
    if (!best || score < best.score - 1e-6) best = { rotation: q, score, supportVolume: sup.supportVolume * stride };
    progress((idx + 1) / candidates.length, 'Trying orientations');
  });
  const b = best as unknown as { rotation: Quat; supportVolume: number };
  return { rotation: b.rotation, supportVolume: b.supportVolume, tried: candidates.length };
}

function decimate(pos: Float32Array, stride: number): Float32Array {
  const tris = Math.floor(pos.length / 9 / stride);
  const out = new Float32Array(tris * 9);
  for (let t = 0; t < tris; t++) out.set(pos.subarray(t * stride * 9, t * stride * 9 + 9), t * 9);
  return out;
}
