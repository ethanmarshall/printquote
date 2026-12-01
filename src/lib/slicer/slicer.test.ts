import { describe, expect, it } from 'vitest';
import { effectiveSettings, gramsFromFilament, overrideArgs, serverMaterial, sliceBackend, sliceKey } from './index';
import { fdmMachine, slaMachine, standardFdm } from '../../test/fixtures';

const model = { id: 'm', rotation: [0, 0, 0, 1] as [number, number, number, number], sourceUnit: 'mm' as const };
const noServer = { slicerService: { enabled: false, url: '' } };
const server = { slicerService: { enabled: true, url: '/api/slice' } };

describe('slicer helpers', () => {
  it('picks the desktop CLI first, then the server, only for FDM', () => {
    const plain = fdmMachine();
    const cli = { ...plain, slicerKind: 'orcaslicer' as const, slicerPath: '/opt/orca-slicer' };
    expect(sliceBackend(plain, noServer, true)).toBeNull();
    expect(sliceBackend(cli, noServer, true)).toBe('desktop');
    expect(sliceBackend(cli, noServer, false)).toBeNull(); // web: no local CLI
    expect(sliceBackend(cli, server, false)).toBe('server');
    expect(sliceBackend(plain, server, true)).toBe('server');
    expect(sliceBackend({ ...cli, slicerAuto: false }, server, true)).toBeNull();
    expect(sliceBackend({ ...slaMachine(), slicerKind: 'orcaslicer', slicerPath: '/x' }, server, true)).toBeNull();
  });

  it('builds per-slicer override arguments', () => {
    const s = { layerHeight: 0.16, infillPct: 22.5, supports: false };
    expect(overrideArgs('prusaslicer', s)).toEqual(['--layer-height=0.16', '--fill-density=22.5%', '--no-support-material']);
    expect(overrideArgs('orcaslicer', s)).toEqual(['--layer_height', '0.16', '--sparse_infill_density', '22.5%', '--enable_support', '0']);
    expect(overrideArgs('bambustudio', { ...s, supports: true })).toContain('1');
    expect(overrideArgs('none', s)).toEqual([]);
  });

  it('uses line overrides over the preset', () => {
    const q = standardFdm();
    expect(effectiveSettings({ layerHeight: null, infillPct: 40, supports: null }, q)).toEqual({
      layerHeight: q.layerHeight,
      infillPct: 40,
      supports: q.supports,
    });
  });

  it('changes the key when anything the slice depends on changes', () => {
    const m = { ...fdmMachine(), slicerKind: 'orcaslicer' as const, slicerPath: '/opt/orca' };
    const s = { layerHeight: 0.2, infillPct: 15, supports: true };
    const k = sliceKey('desktop', model, m, s);
    expect(sliceKey('desktop', model, m, { ...s })).toBe(k);
    expect(sliceKey('desktop', { ...model, rotation: [0, 0, 0.7071068, 0.7071068] }, m, s)).not.toBe(k);
    expect(sliceKey('desktop', { ...model, sourceUnit: 'in' }, m, s)).not.toBe(k);
    expect(sliceKey('desktop', model, { ...m, slicerConfigPath: 'a.json' }, s)).not.toBe(k);
    expect(sliceKey('desktop', model, m, { ...s, infillPct: 20 })).not.toBe(k);
    expect(sliceKey('server', model, m, s, '/api/slice')).not.toBe(k);
    expect(sliceKey('server', model, { ...m, serverPrinter: 'bambu-x1' }, s, '/api/slice')).not.toBe(sliceKey('server', model, m, s, '/api/slice'));
  });

  it('converts filament length to grams of our material', () => {
    // 1000 mm of 1.75 mm filament is 2.405 cm3; PLA at 1.24 g/cm3 is 2.98 g
    expect(gramsFromFilament(1000, 1.75, 1.24)).toBeCloseTo(2.983, 2);
  });

  it('maps material names onto the server list', () => {
    const list = ['PLA', 'PETG', 'ABS', 'ASA', 'nylon'];
    expect(serverMaterial({ name: 'PETG HF' }, list)).toBe('PETG');
    expect(serverMaterial({ name: 'PA-CF (nylon carbon)' }, list)).toBe('nylon');
    expect(serverMaterial({ name: 'TPU 95A' }, list)).toBe('PLA');
    expect(serverMaterial(null, list)).toBe('PLA');
  });
});
