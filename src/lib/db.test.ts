import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { loadAll, PrintQuoteDB, pruneOrphanModels } from './db';
import { MACHINE_TEMPLATES } from './defaults';

describe('local database', () => {
  it('seeds profiles once, orders them, and picks a deterministic default machine', async () => {
    const db = new PrintQuoteDB(`test-${Math.random()}`);
    const first = await loadAll(db);
    expect(first.machines).toHaveLength(MACHINE_TEMPLATES.length);
    expect(first.machines.map((m) => m.technology)).toEqual(
      [...first.machines.map((m) => m.technology)].sort((a, b) => ['FDM', 'SLA', 'SLS'].indexOf(a) - ['FDM', 'SLA', 'SLS'].indexOf(b)),
    );
    expect(first.machines.find((m) => m.id === first.settings.defaultMachineId)?.name).toBe(MACHINE_TEMPLATES[0].name);
    expect(first.materials.find((m) => m.id === first.settings.defaultMaterialId)?.name).toBe('PLA');
    expect(first.qualities.find((q) => q.id === first.settings.defaultQualityId)?.name).toBe('Standard');
    expect(first.qualities.filter((q) => q.technology === 'FDM').map((q) => q.name)).toEqual(['Draft', 'Standard', 'Fine']);
    const second = await loadAll(db);
    expect(second.machines).toHaveLength(MACHINE_TEMPLATES.length);
    expect(second.settings.defaultMachineId).toBe(first.settings.defaultMachineId);
    db.close();
  });

  it('prunes meshes no quote references', async () => {
    const db = new PrintQuoteDB(`test-${Math.random()}`);
    const model = (id: string) => ({
      id,
      name: id,
      fileName: `${id}.stl`,
      format: 'stl' as const,
      sourceUnit: 'mm' as const,
      detectedUnit: null,
      rawMaxDim: 1,
      warnings: [],
      positions: new Float32Array(9),
      rotation: [0, 0, 0, 1] as [number, number, number, number],
      thumbnail: '',
      createdAt: 0,
    });
    await db.models.bulkPut([model('a'), model('b'), model('c')]);
    await db.quotes.put({
      id: 'q',
      number: 'Q-1',
      status: 'draft',
      createdAt: 0,
      updatedAt: 0,
      validUntil: '2030-01-01',
      customer: { name: '', company: '', email: '', phone: '', address: '' },
      lines: [{ modelId: 'a' } as never],
      rush: false,
      shipping: null,
      notes: '',
      terms: '',
      totalSnapshot: 0,
      currency: 'USD',
    });
    expect(await pruneOrphanModels(new Set(['b']), db)).toBe(1);
    expect((await db.models.toCollection().primaryKeys()).sort()).toEqual(['a', 'b']);
    db.close();
  });
});
