import { describe, expect, it } from 'vitest';
import { analyzeMesh, autoOrientRotation, estimateSupport, layFlatRotation, topologyCheck } from './analysis';
import { estimatePrint, effectiveSpeed } from './estimate';
import { computeBounds, flipWinding, placeOnBed, quatFromAxisAngle, transformPositions } from './math';
import { parseStl, toBinaryStl } from './parsers/stl';
import { parseObj } from './parsers/obj';
import { parse3mf } from './parsers/threemf';
import { asciiStl, box, concat, fdmMachine, make3mf, pla, resin, slaMachine, slsMachine, standardFdm, standardSla, standardSls } from '../../test/fixtures';

const cube = () => placeOnBed(box(20, 20, 20));

describe('analysis', () => {
  it('measures a cube', () => {
    const a = analyzeMesh(cube(), 45, 20);
    expect(a.volume).toBeCloseTo(8000, 1);
    expect(a.surfaceArea).toBeCloseTo(2400, 1);
    expect(a.triangleCount).toBe(12);
    expect(a.centerOfMass.z).toBeCloseTo(10, 3);
    expect(a.bbox.size).toEqual({ x: 20, y: 20, z: 20 });
    expect(a.topArea).toBeCloseTo(400);
    expect(a.sideArea).toBeCloseTo(1600);
    expect(a.bedContactArea).toBeCloseTo(400);
    expect(a.validation.watertight).toBe(true);
    expect(a.validation.issues).toHaveLength(0);
    expect(a.overhangArea).toBe(0);
  });
  it('detects open meshes', () => {
    const a = analyzeMesh(cube().slice(0, 9 * 11), 45, 20);
    expect(a.validation.watertight).toBe(false);
    expect(a.validation.boundaryEdges).toBe(3);
  });
  it('detects inverted normals', () => {
    const a = analyzeMesh(flipWinding(cube()), 45, 20);
    expect(a.validation.invertedNormals).toBe(true);
    expect(a.volume).toBeCloseTo(8000, 1);
  });
  it('detects non-manifold edges and zero volume', () => {
    const t = topologyCheck(concat(box(10, 10, 10), box(10, 10, 10, 10, 0, 0)));
    // two boxes sharing a face: the shared edges are used by four triangles
    expect(t.nonManifold).toBeGreaterThan(0);
    const flat = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    expect(analyzeMesh(flat, 45, 1).validation.zeroVolume).toBe(true);
  });
  it('flags scale problems and suggests inches', () => {
    const tiny = placeOnBed(box(0.5, 0.5, 0.5));
    const v = analyzeMesh(tiny, 45, 0.5).validation;
    expect(v.scaleWarning).toBe('tiny');
    expect(v.suggestedUnit).toBe('in');
  });
  it('estimates support under a T shape and none for a cube', () => {
    // 10x10x20 post with a 30x10x5 cap on top: two 10x10 overhangs at z = 20
    const t = placeOnBed(concat(box(10, 10, 20, 10, 0, 0), box(30, 10, 5, 0, 0, 20)));
    const s = estimateSupport(t, 45);
    expect(s.overhangArea).toBeGreaterThan(150);
    expect(s.supportVolume).toBeGreaterThan(2 * 10 * 10 * 20 * 0.8);
    expect(s.supportVolume).toBeLessThan(2 * 10 * 10 * 20 * 1.6);
    expect(estimateSupport(cube(), 45).supportVolume).toBe(0);
  });
  it('lay flat and auto-orient remove the overhang of an upside-down T', () => {
    const t = concat(box(10, 10, 20, 10, 0, 0), box(30, 10, 5, 0, 0, 20));
    const q = autoOrientRotation(t, 45, { x: 200, y: 200, z: 200 }).rotation;
    const oriented = placeOnBed(transformPositions(t, q));
    expect(estimateSupport(oriented, 45).supportVolume).toBeLessThan(estimateSupport(placeOnBed(t.slice()), 45).supportVolume);
    const flat = placeOnBed(transformPositions(box(40, 30, 2), layFlatRotation(box(40, 30, 2))));
    expect(computeBounds(flat).size.z).toBeCloseTo(2, 3);
  });
  it('rotations preserve volume', () => {
    const q = quatFromAxisAngle({ x: 1, y: 1, z: 0 }, 0.7);
    const a = analyzeMesh(placeOnBed(transformPositions(box(10, 20, 30), q)), 45, 30);
    expect(a.volume).toBeCloseTo(6000, 0);
  });
});

describe('parsers', () => {
  it('round-trips binary STL and reads ASCII STL', () => {
    const b = toBinaryStl(box(10, 10, 10));
    const p = parseStl(b.buffer as ArrayBuffer);
    expect(p.positions.length).toBe(108);
    const ascii = new TextEncoder().encode(asciiStl(box(10, 10, 10)));
    const pa = parseStl(ascii.buffer as ArrayBuffer);
    expect(Array.from(pa.positions)).toEqual(Array.from(box(10, 10, 10)));
  });
  it('treats binary STL with a "solid" header as binary', () => {
    const b = toBinaryStl(box(10, 10, 10));
    b.set(new TextEncoder().encode('solid exported by CAD'), 0);
    expect(parseStl(b.buffer as ArrayBuffer).positions.length).toBe(108);
  });
  it('reads OBJ with quads and negative indices', () => {
    const obj = `v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nf 1 2 3 4\nf -4/1/1 -2/2/2 -1/3/3\n`;
    const p = parseObj(obj);
    expect(p.positions.length).toBe(27);
  });
  it('reads 3MF with components, transforms and units', () => {
    const p = parse3mf(make3mf());
    expect(p.unit).toBe('mm');
    expect(p.positions.length).toBe(108);
    expect(computeBounds(p.positions).min.x).toBeCloseTo(10);
    expect(parse3mf(make3mf('inch')).unit).toBe('in');
  });
});

describe('print estimate', () => {
  const a = analyzeMesh(placeOnBed(box(40, 40, 40)), 45, 40);
  it('uses less time and material with lower infill', () => {
    const lo = estimatePrint(a, fdmMachine(), pla(), standardFdm(), { infillPct: 10 });
    const hi = estimatePrint(a, fdmMachine(), pla(), standardFdm(), { infillPct: 80 });
    expect(hi.materialGrams).toBeGreaterThan(lo.materialGrams);
    expect(hi.timeHours).toBeGreaterThan(lo.timeHours);
    // 40 mm cube at 15 percent gyroid: plausible range for a modern FDM printer
    const std = estimatePrint(a, fdmMachine(), pla(), standardFdm());
    expect(std.materialGrams).toBeGreaterThan(15);
    expect(std.materialGrams).toBeLessThan(45);
    expect(std.timeHours).toBeGreaterThan(0.4);
    expect(std.timeHours).toBeLessThan(4);
  });
  it('takes longer at finer layers and scales with calibration', () => {
    const coarse = estimatePrint(a, fdmMachine(), pla(), standardFdm(), { layerHeight: 0.28 });
    const fine = estimatePrint(a, fdmMachine(), pla(), standardFdm(), { layerHeight: 0.1 });
    expect(fine.timeHours).toBeGreaterThan(coarse.timeHours);
    const cal = estimatePrint(a, { ...fdmMachine(), timeCalibration: 1.2 }, pla(), standardFdm());
    expect(cal.timeHours).toBeCloseTo(estimatePrint(a, fdmMachine(), pla(), standardFdm()).timeHours * 1.2);
  });
  it('resin time depends on height and is shared across the plate', () => {
    const one = estimatePrint(a, slaMachine(), resin(), standardSla(), {}, 1);
    const four = estimatePrint(a, slaMachine(), resin(), standardSla(), {}, 4);
    expect(four.partsPerBuild).toBe(4);
    expect(four.timeHours).toBeCloseTo(one.timeHours / 4);
    expect(one.materialGrams).toBeCloseTo(64 * 1.1, 0);
  });
  it('SLS nests parts and adds cool-down machine time', () => {
    const e = estimatePrint(a, slsMachine(), pla(), standardSls(), {}, 10);
    expect(e.partsPerBuild).toBeGreaterThan(1);
    expect(e.idleMachineHours).toBeGreaterThan(0);
  });
  it('acceleration limits short moves', () => {
    expect(effectiveSpeed(200, 1000, 2)).toBeLessThan(50);
    expect(effectiveSpeed(200, 20000, 500)).toBeGreaterThan(190);
  });
});
