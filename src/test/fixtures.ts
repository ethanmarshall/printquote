import { strToU8, zipSync } from 'fflate';
import type { MachineProfile, MaterialProfile, QualityPreset } from '../types';
import { MACHINE_TEMPLATES, MATERIAL_TEMPLATES, QUALITY_TEMPLATES, defaultSettings } from '../lib/defaults';

/** Axis-aligned box as an outward-wound triangle soup. */
export function box(sx: number, sy: number, sz: number, ox = 0, oy = 0, oz = 0): Float32Array {
  const v = [
    [0, 0, 0],
    [sx, 0, 0],
    [sx, sy, 0],
    [0, sy, 0],
    [0, 0, sz],
    [sx, 0, sz],
    [sx, sy, sz],
    [0, sy, sz],
  ].map(([x, y, z]) => [x + ox, y + oy, z + oz]);
  const f = [
    [0, 2, 1],
    [0, 3, 2], // bottom (-z)
    [4, 5, 6],
    [4, 6, 7], // top (+z)
    [0, 1, 5],
    [0, 5, 4], // front (-y)
    [2, 3, 7],
    [2, 7, 6], // back (+y)
    [1, 2, 6],
    [1, 6, 5], // right (+x)
    [3, 0, 4],
    [3, 4, 7], // left (-x)
  ];
  return new Float32Array(f.flatMap((t) => t.flatMap((i) => v[i])));
}

export const concat = (...arrs: Float32Array[]) => {
  const out = new Float32Array(arrs.reduce((a, b) => a + b.length, 0));
  let o = 0;
  for (const a of arrs) {
    out.set(a, o);
    o += a.length;
  }
  return out;
};

export function asciiStl(pos: Float32Array): string {
  let s = 'solid test\n';
  for (let i = 0; i < pos.length; i += 9) {
    s += ' facet normal 0 0 0\n  outer loop\n';
    for (let k = 0; k < 9; k += 3) s += `   vertex ${pos[i + k]} ${pos[i + k + 1]} ${pos[i + k + 2]}\n`;
    s += '  endloop\n endfacet\n';
  }
  return s + 'endsolid test\n';
}

export function make3mf(unit = 'millimeter', transform = '1 0 0 0 1 0 0 0 1 10 0 0'): ArrayBuffer {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="${unit}" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
 <resources>
  <object id="1" type="model"><mesh>
   <vertices>
    <vertex x="0" y="0" z="0"/><vertex x="10" y="0" z="0"/><vertex x="10" y="10" z="0"/><vertex x="0" y="10" z="0"/>
    <vertex x="0" y="0" z="10"/><vertex x="10" y="0" z="10"/><vertex x="10" y="10" z="10"/><vertex x="0" y="10" z="10"/>
   </vertices>
   <triangles>
    <triangle v1="0" v2="2" v3="1"/><triangle v1="0" v2="3" v3="2"/>
    <triangle v1="4" v2="5" v3="6"/><triangle v1="4" v2="6" v3="7"/>
    <triangle v1="0" v2="1" v3="5"/><triangle v1="0" v2="5" v3="4"/>
    <triangle v1="2" v2="3" v3="7"/><triangle v1="2" v2="7" v3="6"/>
    <triangle v1="1" v2="2" v3="6"/><triangle v1="1" v2="6" v3="5"/>
    <triangle v1="3" v2="0" v3="4"/><triangle v1="3" v2="4" v3="7"/>
   </triangles>
  </mesh></object>
  <object id="2" type="model"><components><component objectid="1" transform="${transform}"/></components></object>
 </resources>
 <build><item objectid="2"/></build>
</model>`;
  const zip = zipSync({ '3D/3dmodel.model': strToU8(xml), '[Content_Types].xml': strToU8('<Types/>') });
  return zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength) as ArrayBuffer;
}

const template = (name: string) => MACHINE_TEMPLATES.find((m) => m.name.startsWith(name))!;
// Tests pin specific templates by name so reordering or adding templates never changes them.
export const fdmMachine = (): MachineProfile => ({ ...template('CoreXY FDM'), id: 'm1' });
export const slaMachine = (): MachineProfile => ({ ...template('MSLA resin'), id: 'm2' });
export const slsMachine = (): MachineProfile => ({ ...template('Benchtop SLS'), id: 'm3' });
export const pla = (): MaterialProfile => ({ ...MATERIAL_TEMPLATES[0], id: 'mat1' });
export const resin = (): MaterialProfile => ({ ...MATERIAL_TEMPLATES[5], id: 'mat2' });
export const standardFdm = (): QualityPreset => ({ ...QUALITY_TEMPLATES[1], id: 'q1' });
export const standardSla = (): QualityPreset => ({ ...QUALITY_TEMPLATES[4], id: 'q2' });
export const standardSls = (): QualityPreset => ({ ...QUALITY_TEMPLATES[7], id: 'q3' });
export const pricing = () => defaultSettings().pricing;
