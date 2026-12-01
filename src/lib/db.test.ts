import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { loadAll, PrintQuoteDB, pruneOrphanModels } from './db';
import { DEFAULT_MACHINE_NAME, defaultSettings, MACHINE_TEMPLATES, SEED_VERSION, seedProfiles } from './defaults';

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

  it('makes the Bambu Lab H3C the default on fresh installs', async () => {
    const db = new PrintQuoteDB(`test-${Math.random()}`);
    const { settings, machines } = await loadAll(db);
    const dm = machines.find((m) => m.id === settings.defaultMachineId);
    expect(dm?.name).toBe(DEFAULT_MACHINE_NAME);
    expect(dm?.buildVolume).toEqual({ x: 330, y: 320, z: 325 });
    expect(settings.seedVersion).toBe(SEED_VERSION);
    db.close();
  });

  it('adds the H3C to an existing install once, and respects a later deletion', async () => {
    const db = new PrintQuoteDB(`test-${Math.random()}`);
    // An install from before the H3C existed: no seedVersion, older template set, CoreXY default.
    const old = seedProfiles();
    old.machines = old.machines.filter((m) => m.name !== DEFAULT_MACHINE_NAME);
    const coreXy = old.machines.find((m) => m.name.startsWith('CoreXY'))!;
    const legacy = { ...defaultSettings(), onboarded: true, defaultMachineId: coreXy.id } as Partial<ReturnType<typeof defaultSettings>>;
    delete legacy.seedVersion;
    await db.settings.put(legacy as ReturnType<typeof defaultSettings>);
    await db.machines.bulkPut(old.machines);
    await db.materials.bulkPut(old.materials);
    await db.qualities.bulkPut(old.qualities);

    const migrated = await loadAll(db);
    const h3c = migrated.machines.find((m) => m.name === DEFAULT_MACHINE_NAME);
    expect(h3c).toBeDefined();
    expect(migrated.settings.defaultMachineId).toBe(h3c!.id);
    expect(migrated.machines).toHaveLength(old.machines.length + 1);
    expect(migrated.settings.onboarded).toBe(true);

    // The user deletes it and picks another default: it must not come back.
    await db.machines.delete(h3c!.id);
    await db.settings.put({ ...migrated.settings, defaultMachineId: coreXy.id });
    const after = await loadAll(db);
    expect(after.machines.some((m) => m.name === DEFAULT_MACHINE_NAME)).toBe(false);
    expect(after.settings.defaultMachineId).toBe(coreXy.id);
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
