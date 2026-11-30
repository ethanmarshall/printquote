import type { ParsedMesh } from './types';

/** Wavefront OBJ: v / f records, polygon faces fan-triangulated, negative indices supported. */
export function parseObj(text: string): ParsedMesh {
  const verts: number[] = [];
  const out: number[] = [];
  const warnings: string[] = [];
  let badFaces = 0;
  const lines = text.split(/\r?\n/);
  for (let li = 0; li < lines.length; li++) {
    let line = lines[li];
    while (line.endsWith('\\') && li + 1 < lines.length) line = line.slice(0, -1) + ' ' + lines[++li];
    const s = line.trim();
    if (s.startsWith('v ')) {
      const p = s.split(/\s+/);
      verts.push(+p[1], +p[2], +p[3]);
    } else if (s.startsWith('f ')) {
      const p = s.split(/\s+/).slice(1);
      const idx: number[] = [];
      for (const tok of p) {
        const raw = parseInt(tok.split('/')[0], 10);
        if (!Number.isFinite(raw) || raw === 0) continue;
        const vi = raw > 0 ? raw - 1 : verts.length / 3 + raw;
        if (vi < 0 || vi >= verts.length / 3) continue;
        idx.push(vi);
      }
      if (idx.length < 3) {
        badFaces++;
        continue;
      }
      for (let k = 1; k + 1 < idx.length; k++) {
        for (const vi of [idx[0], idx[k], idx[k + 1]]) out.push(verts[vi * 3], verts[vi * 3 + 1], verts[vi * 3 + 2]);
      }
    }
  }
  if (badFaces) warnings.push(`${badFaces} malformed face(s) skipped.`);
  if (out.length === 0) throw new Error('No faces found in OBJ file.');
  return { positions: new Float32Array(out), unit: null, warnings };
}
