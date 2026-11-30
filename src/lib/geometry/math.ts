// Minimal vector and quaternion helpers so geometry workers do not have to bundle three.js.
import type { LengthUnit, Vec3 } from '../../types';

export type Quat = [number, number, number, number]; // x, y, z, w

export const IDENTITY: Quat = [0, 0, 0, 1];

export const UNIT_SCALE: Record<LengthUnit, number> = { mm: 1, cm: 10, in: 25.4 };

export function quatMultiply(a: Quat, b: Quat): Quat {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

export function quatNormalize(q: Quat): Quat {
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
}

export function quatFromAxisAngle(axis: Vec3, angle: number): Quat {
  const l = Math.hypot(axis.x, axis.y, axis.z) || 1;
  const s = Math.sin(angle / 2) / l;
  return [axis.x * s, axis.y * s, axis.z * s, Math.cos(angle / 2)];
}

/** Rotation that takes unit vector `from` onto unit vector `to`. */
export function quatFromUnitVectors(from: Vec3, to: Vec3): Quat {
  let r = from.x * to.x + from.y * to.y + from.z * to.z + 1;
  let x: number, y: number, z: number;
  if (r < 1e-8) {
    // Opposite vectors: rotate 180 degrees around any perpendicular axis.
    r = 0;
    if (Math.abs(from.x) > Math.abs(from.z)) {
      x = -from.y;
      y = from.x;
      z = 0;
    } else {
      x = 0;
      y = -from.z;
      z = from.y;
    }
  } else {
    x = from.y * to.z - from.z * to.y;
    y = from.z * to.x - from.x * to.z;
    z = from.x * to.y - from.y * to.x;
  }
  return quatNormalize([x, y, z, r]);
}

/** Returns a new array with every vertex rotated by q and multiplied by scale. */
export function transformPositions(src: Float32Array, q: Quat, scale = 1): Float32Array {
  const out = new Float32Array(src.length);
  const [qx, qy, qz, qw] = q;
  for (let i = 0; i < src.length; i += 3) {
    const vx = src[i] * scale;
    const vy = src[i + 1] * scale;
    const vz = src[i + 2] * scale;
    // t = 2 * cross(q.xyz, v)
    const tx = 2 * (qy * vz - qz * vy);
    const ty = 2 * (qz * vx - qx * vz);
    const tz = 2 * (qx * vy - qy * vx);
    out[i] = vx + qw * tx + (qy * tz - qz * ty);
    out[i + 1] = vy + qw * ty + (qz * tx - qx * tz);
    out[i + 2] = vz + qw * tz + (qx * ty - qy * tx);
  }
  return out;
}

export function computeBounds(pos: Float32Array) {
  let minX = Infinity,
    minY = Infinity,
    minZ = Infinity;
  let maxX = -Infinity,
    maxY = -Infinity,
    maxZ = -Infinity;
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i],
      y = pos[i + 1],
      z = pos[i + 2];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  if (!Number.isFinite(minX)) return { min: { x: 0, y: 0, z: 0 }, max: { x: 0, y: 0, z: 0 }, size: { x: 0, y: 0, z: 0 } };
  return {
    min: { x: minX, y: minY, z: minZ },
    max: { x: maxX, y: maxY, z: maxZ },
    size: { x: maxX - minX, y: maxY - minY, z: maxZ - minZ },
  };
}

/** Translate in place so the part is centered on the plate (XY) and resting on it (Z = 0). */
export function placeOnBed(pos: Float32Array): Float32Array {
  const b = computeBounds(pos);
  const cx = (b.min.x + b.max.x) / 2;
  const cy = (b.min.y + b.max.y) / 2;
  const mz = b.min.z;
  for (let i = 0; i < pos.length; i += 3) {
    pos[i] -= cx;
    pos[i + 1] -= cy;
    pos[i + 2] -= mz;
  }
  return pos;
}

/** Flip triangle winding in place (fixes inverted normals). */
export function flipWinding(pos: Float32Array): Float32Array {
  for (let i = 0; i < pos.length; i += 9) {
    for (let k = 0; k < 3; k++) {
      const t = pos[i + 3 + k];
      pos[i + 3 + k] = pos[i + 6 + k];
      pos[i + 6 + k] = t;
    }
  }
  return pos;
}
