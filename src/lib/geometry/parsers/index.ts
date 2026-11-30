import { parse3mf } from './threemf';
import { parseObj } from './obj';
import { parseStep } from './step';
import { parseStl } from './stl';
import type { ModelFormat, ParsedMesh } from './types';

export * from './types';

export async function parseModel(format: ModelFormat, buf: ArrayBuffer): Promise<ParsedMesh> {
  let parsed: ParsedMesh;
  switch (format) {
    case 'stl':
      parsed = parseStl(buf);
      break;
    case 'obj':
      parsed = parseObj(new TextDecoder().decode(buf));
      break;
    case '3mf':
      parsed = parse3mf(buf);
      break;
    case 'step':
      parsed = await parseStep(buf);
      break;
  }
  // Drop triangles with NaN/Infinity coordinates rather than poisoning every measurement.
  const p = parsed.positions;
  let bad = 0;
  for (let i = 0; i < p.length; i++) if (!Number.isFinite(p[i])) bad++;
  if (bad) {
    const keep: number[] = [];
    for (let t = 0; t < p.length; t += 9) {
      let ok = true;
      for (let k = 0; k < 9; k++) if (!Number.isFinite(p[t + k])) ok = false;
      if (ok) for (let k = 0; k < 9; k++) keep.push(p[t + k]);
    }
    parsed = { ...parsed, positions: new Float32Array(keep), warnings: [...parsed.warnings, 'Removed triangles with invalid coordinates.'] };
  }
  if (parsed.positions.length < 9) throw new Error('The file contains no triangles.');
  return parsed;
}
