// Procedural test shapes with known volumes. No imports, so the sample generator script can
// load this file directly with Node's type stripping.

export type Soup = Float32Array;

function soup(tris: number[][][]): Soup {
  const out = new Float32Array(tris.length * 9);
  tris.forEach((t, i) => t.forEach((v, k) => out.set(v, i * 9 + k * 3)));
  return out;
}

/** Axis-aligned box with outward winding, min corner at the origin. Volume = sx * sy * sz. */
export function makeBox(sx: number, sy: number, sz: number): Soup {
  const v = [
    [0, 0, 0],
    [sx, 0, 0],
    [sx, sy, 0],
    [0, sy, 0],
    [0, 0, sz],
    [sx, 0, sz],
    [sx, sy, sz],
    [0, sy, sz],
  ];
  const f = [
    [0, 2, 1],
    [0, 3, 2],
    [4, 5, 6],
    [4, 6, 7],
    [0, 1, 5],
    [0, 5, 4],
    [2, 3, 7],
    [2, 7, 6],
    [1, 2, 6],
    [1, 6, 5],
    [3, 0, 4],
    [3, 4, 7],
  ];
  return soup(f.map((t) => t.map((i) => v[i])));
}

/**
 * Closed UV sphere centred at (0, 0, r). Triangle fans at the poles keep it watertight.
 * Its volume approaches 4/3 pi r^3 from below as segments increase.
 */
export function makeSphere(r: number, segments = 64, rings = 32): Soup {
  const p = (ring: number, seg: number): number[] => {
    const theta = (ring / rings) * Math.PI; // 0 at the top pole
    const phi = (seg / segments) * Math.PI * 2;
    return [r * Math.sin(theta) * Math.cos(phi), r * Math.sin(theta) * Math.sin(phi), r + r * Math.cos(theta)];
  };
  const tris: number[][][] = [];
  for (let ring = 0; ring < rings; ring++) {
    for (let seg = 0; seg < segments; seg++) {
      const a = p(ring, seg);
      const b = p(ring + 1, seg);
      const c = p(ring + 1, seg + 1);
      const d = p(ring, seg + 1);
      if (ring === 0) tris.push([a, b, c]);
      else if (ring === rings - 1) tris.push([a, b, d]);
      else tris.push([a, b, c], [a, c, d]);
    }
  }
  return soup(tris);
}

/** Exact volume of the polygonal prism produced by makeCylinder. */
export const prismVolume = (r: number, h: number, segments: number) => (segments / 2) * r * r * Math.sin((2 * Math.PI) / segments) * h;

/** Closed cylinder (regular prism) standing on z = 0, axis along Z. */
export function makeCylinder(r: number, h: number, segments = 128): Soup {
  const tris: number[][][] = [];
  const pt = (i: number, z: number) => [r * Math.cos((i / segments) * Math.PI * 2), r * Math.sin((i / segments) * Math.PI * 2), z];
  for (let i = 0; i < segments; i++) {
    const b0 = pt(i, 0);
    const b1 = pt(i + 1, 0);
    const t0 = pt(i, h);
    const t1 = pt(i + 1, h);
    tris.push([b0, b1, t1], [b0, t1, t0]); // side, outward
    tris.push([[0, 0, 0], b1, b0]); // bottom, facing -Z
    tris.push([[0, 0, h], t0, t1]); // top, facing +Z
  }
  return soup(tris);
}

/** T shape: a 20 x 20 x 40 post under a 50 x 20 x 8 cap, giving two 15 x 20 overhangs. Volume 24000. */
export function makeTee(): Soup {
  const post = makeBox(20, 20, 40).map((v, i) => (i % 3 === 0 ? v + 15 : v));
  const cap = makeBox(50, 20, 8).map((v, i) => (i % 3 === 2 ? v + 40 : v));
  const out = new Float32Array(post.length + cap.length);
  out.set(post, 0);
  out.set(cap, post.length);
  return out;
}

/** Minimal binary STL writer (normals left at zero; readers recompute them from winding). */
export function binaryStl(pos: Soup, header = 'PrintQuote sample'): Uint8Array {
  const n = pos.length / 9;
  const buf = new ArrayBuffer(84 + n * 50);
  const dv = new DataView(buf);
  new Uint8Array(buf).set(new TextEncoder().encode(header).subarray(0, 80));
  dv.setUint32(80, n, true);
  for (let t = 0; t < n; t++) for (let k = 0; k < 9; k++) dv.setFloat32(84 + t * 50 + 12 + k * 4, pos[t * 9 + k], true);
  return new Uint8Array(buf);
}

export function asciiStl(pos: Soup, name = 'sample'): string {
  const lines = [`solid ${name}`];
  for (let i = 0; i < pos.length; i += 9) {
    lines.push('  facet normal 0 0 0', '    outer loop');
    for (let k = 0; k < 9; k += 3) lines.push(`      vertex ${pos[i + k]} ${pos[i + k + 1]} ${pos[i + k + 2]}`);
    lines.push('    endloop', '  endfacet');
  }
  lines.push(`endsolid ${name}`);
  return lines.join('\n') + '\n';
}
