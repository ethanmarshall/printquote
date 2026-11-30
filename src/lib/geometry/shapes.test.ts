import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { analyzeMesh } from './analysis';
import { computeBounds, placeOnBed, transformPositions, UNIT_SCALE, IDENTITY } from './math';
import { parseStl } from './parsers/stl';
import { estimatePrint } from './estimate';
import { makeBox, makeCylinder, makeSphere, makeTee, prismVolume } from '../../test/shapes';
import { fdmMachine, pla, standardFdm } from '../../test/fixtures';

const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b);

function sample(name: string): ArrayBuffer {
  const buf = readFileSync(new URL(`../../../samples/${name}`, import.meta.url));
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
}

describe('known shapes', () => {
  it('cube: exact volume, area and center of mass', () => {
    const a = analyzeMesh(makeBox(20, 20, 20), 45, 20);
    expect(a.volume).toBeCloseTo(8000, 3);
    expect(a.surfaceArea).toBeCloseTo(2400, 3);
    expect(a.centerOfMass.x).toBeCloseTo(10, 6);
    expect(a.centerOfMass.y).toBeCloseTo(10, 6);
    expect(a.centerOfMass.z).toBeCloseTo(10, 6);
    expect(a.validation.watertight).toBe(true);
  });

  it('sphere: volume and area converge to 4/3 pi r^3 and 4 pi r^2', () => {
    const r = 15;
    const a = analyzeMesh(makeSphere(r, 128, 64), 45, 2 * r);
    const v = (4 / 3) * Math.PI * r ** 3;
    expect(a.volume).toBeLessThan(v); // inscribed polyhedron
    expect(rel(a.volume, v)).toBeLessThan(0.002);
    expect(rel(a.surfaceArea, 4 * Math.PI * r * r)).toBeLessThan(0.002);
    expect(a.centerOfMass.x).toBeCloseTo(0, 4);
    expect(a.centerOfMass.y).toBeCloseTo(0, 4);
    expect(a.centerOfMass.z).toBeCloseTo(r, 3);
    expect(a.validation.watertight).toBe(true);
    expect(a.validation.inconsistentEdges).toBe(0);
    expect(a.validation.invertedNormals).toBe(false);
  });

  it('sphere: support under the lower cap matches the analytic envelope', () => {
    const r = 15;
    const a = analyzeMesh(makeSphere(r, 96, 48), 45, 2 * r);
    // At 45 degrees the overhanging cap spans radius rho0 = r / sqrt(2). The envelope between the
    // cap and the plate is pi rho0^2 r - (2 pi / 3)(r^3 - (r^2 - rho0^2)^(3/2)), about 0.069 pi r^3.
    const rho0 = r / Math.SQRT2;
    const expected = Math.PI * rho0 ** 2 * r - ((2 * Math.PI) / 3) * (r ** 3 - (r * r - rho0 * rho0) ** 1.5);
    expect(rel(a.supportVolume, expected)).toBeLessThan(0.05);
    // Overhang area: the spherical cap of half-angle 45 degrees, 2 pi r^2 (1 - cos 45), minus the
    // ring that sits within BED_EPS of the plate.
    expect(rel(a.overhangArea, 2 * Math.PI * r * r * (1 - Math.SQRT1_2))).toBeLessThan(0.1);
  });

  it('cylinder: matches the exact prism volume and approaches pi r^2 h', () => {
    const r = 10;
    const h = 30;
    const n = 128;
    const a = analyzeMesh(makeCylinder(r, h, n), 45, h);
    expect(rel(a.volume, prismVolume(r, h, n))).toBeLessThan(1e-5);
    expect(rel(a.volume, Math.PI * r * r * h)).toBeLessThan(0.001);
    expect(rel(a.sideArea, 2 * Math.PI * r * h)).toBeLessThan(0.001);
    expect(rel(a.topArea, Math.PI * r * r)).toBeLessThan(0.001);
    expect(a.centerOfMass.z).toBeCloseTo(h / 2, 3);
    expect(a.overhangArea).toBe(0);
    expect(a.validation.watertight).toBe(true);
  });

  it('cylinder lying on its side needs support under the curved face', () => {
    const lying = placeOnBed(transformPositions(makeCylinder(10, 30), [Math.SQRT1_2, 0, 0, Math.SQRT1_2]));
    const a = analyzeMesh(lying, 45, 30);
    expect(a.bbox.size.z).toBeCloseTo(20, 2);
    expect(a.supportVolume).toBeGreaterThan(0);
  });

  it('tee: 24 cm3 with two 15 x 20 mm overhangs 40 mm up', () => {
    const a = analyzeMesh(placeOnBed(makeTee()), 45, 50);
    expect(a.volume).toBeCloseTo(24000, 1);
    expect(rel(a.overhangArea, 600)).toBeLessThan(0.05);
    expect(rel(a.supportVolume, 2 * 15 * 20 * 40)).toBeLessThan(0.05);
  });

  it('estimated filament for a solid-ish cylinder is plausible', () => {
    const a = analyzeMesh(makeCylinder(10, 30), 45, 30);
    const e = estimatePrint(a, fdmMachine(), pla(), standardFdm(), { infillPct: 100 });
    // 100% infill should use close to the part volume (9.42 cm3 x 1.24 g/cm3 = 11.7 g)
    expect(rel(e.materialGrams, ((Math.PI * 100 * 30) / 1000) * 1.24)).toBeLessThan(0.1);
  });
});

describe('sample STL files', () => {
  it('cube-20mm.stl (binary) and cube-20mm-ascii.stl agree', () => {
    for (const f of ['cube-20mm.stl', 'cube-20mm-ascii.stl']) {
      const p = parseStl(sample(f));
      const a = analyzeMesh(placeOnBed(p.positions), 45, 20);
      expect(a.volume).toBeCloseTo(8000, 2);
      expect(a.validation.issues).toEqual([]);
    }
  });

  it('sphere-r15mm.stl is within 1% of the analytic volume', () => {
    const a = analyzeMesh(placeOnBed(parseStl(sample('sphere-r15mm.stl')).positions), 45, 30);
    expect(rel(a.volume, (4 / 3) * Math.PI * 15 ** 3)).toBeLessThan(0.01);
    expect(a.validation.watertight).toBe(true);
  });

  it('cylinder-r10-h30mm.stl matches the prism volume', () => {
    const a = analyzeMesh(parseStl(sample('cylinder-r10-h30mm.stl')).positions, 45, 30);
    expect(rel(a.volume, prismVolume(10, 30, 128))).toBeLessThan(1e-5);
  });

  it('tee-overhang.stl is binary even though its header starts with "solid"', () => {
    const p = parseStl(sample('tee-overhang.stl'));
    expect(p.positions.length).toBe(24 * 9);
    expect(analyzeMesh(placeOnBed(p.positions), 45, 50).volume).toBeCloseTo(24000, 1);
  });

  it('block-2x1x0.5in.stl is flagged as inches and scales correctly', () => {
    const raw = parseStl(sample('block-2x1x0.5in.stl')).positions;
    const rawMax = Math.max(...Object.values(computeBounds(raw).size));
    const asMm = analyzeMesh(placeOnBed(raw.slice()), 45, rawMax);
    expect(asMm.validation.suggestedUnit).toBe('in');
    const scaled = analyzeMesh(placeOnBed(transformPositions(raw, IDENTITY, UNIT_SCALE.in)), 45, rawMax);
    expect(scaled.bbox.size.x).toBeCloseTo(50.8, 3);
    expect(rel(scaled.volume, 1 * 25.4 ** 3)).toBeLessThan(1e-5);
  });
});
