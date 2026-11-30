import type { ParsedMesh } from './types';

/** Binary STL when the byte length matches the declared triangle count; ASCII otherwise. */
export function isBinaryStl(buf: ArrayBuffer): boolean {
  if (buf.byteLength < 84) return false;
  const n = new DataView(buf).getUint32(80, true);
  if (84 + n * 50 === buf.byteLength) return true;
  // Some exporters write "solid" in binary headers, so only treat it as ASCII if it parses as text.
  const head = new TextDecoder()
    .decode(new Uint8Array(buf, 0, Math.min(512, buf.byteLength)))
    .trimStart()
    .toLowerCase();
  return !(head.startsWith('solid') && head.includes('facet'));
}

export function parseStl(buf: ArrayBuffer): ParsedMesh {
  return isBinaryStl(buf) ? parseBinaryStl(buf) : parseAsciiStl(new TextDecoder().decode(buf));
}

function parseBinaryStl(buf: ArrayBuffer): ParsedMesh {
  const dv = new DataView(buf);
  const declared = dv.getUint32(80, true);
  const available = Math.floor((buf.byteLength - 84) / 50);
  const n = Math.min(declared, available);
  const warnings: string[] = [];
  if (declared !== available) warnings.push(`STL header declares ${declared} triangles but the file holds ${available}.`);
  const out = new Float32Array(n * 9);
  let o = 0;
  for (let t = 0; t < n; t++) {
    const base = 84 + t * 50 + 12; // skip the stored normal; it is recomputed from winding
    for (let k = 0; k < 9; k++) out[o++] = dv.getFloat32(base + k * 4, true);
  }
  return { positions: out, unit: null, warnings };
}

function parseAsciiStl(text: string): ParsedMesh {
  const verts: number[] = [];
  const re = /vertex\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) verts.push(+m[1], +m[2], +m[3]);
  const usable = verts.length - (verts.length % 9);
  const warnings = usable !== verts.length ? ['ASCII STL had an incomplete facet; it was skipped.'] : [];
  if (usable === 0) throw new Error('No triangles found in ASCII STL.');
  return { positions: new Float32Array(verts.slice(0, usable)), unit: null, warnings };
}

/** Encode a triangle soup as binary STL (used for the desktop slicer bridge and downloads). */
export function toBinaryStl(pos: Float32Array): Uint8Array {
  const n = pos.length / 9;
  const buf = new ArrayBuffer(84 + n * 50);
  const dv = new DataView(buf);
  const header = new TextEncoder().encode('PrintQuote binary STL');
  new Uint8Array(buf).set(header.subarray(0, 80));
  dv.setUint32(80, n, true);
  for (let t = 0; t < n; t++) {
    const i = t * 9;
    const base = 84 + t * 50;
    const ux = pos[i + 3] - pos[i],
      uy = pos[i + 4] - pos[i + 1],
      uz = pos[i + 5] - pos[i + 2];
    const wx = pos[i + 6] - pos[i],
      wy = pos[i + 7] - pos[i + 1],
      wz = pos[i + 8] - pos[i + 2];
    let nx = uy * wz - uz * wy,
      ny = uz * wx - ux * wz,
      nz = ux * wy - uy * wx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l;
    ny /= l;
    nz /= l;
    dv.setFloat32(base, nx, true);
    dv.setFloat32(base + 4, ny, true);
    dv.setFloat32(base + 8, nz, true);
    for (let k = 0; k < 9; k++) dv.setFloat32(base + 12 + k * 4, pos[i + k], true);
  }
  return new Uint8Array(buf);
}
