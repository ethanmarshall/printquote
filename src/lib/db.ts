import Dexie, { type Table } from 'dexie';
import type { AppSettings, MachineProfile, MaterialProfile, QualityPreset, Quote, StoredModel, Technology } from '../types';
import { DEFAULT_MACHINE_NAME, defaultSettings, MACHINE_TEMPLATES, MATERIAL_TEMPLATES, SEED_VERSION, seedProfiles, uid } from './defaults';

export class PrintQuoteDB extends Dexie {
  settings!: Table<AppSettings, string>;
  machines!: Table<MachineProfile, string>;
  materials!: Table<MaterialProfile, string>;
  qualities!: Table<QualityPreset, string>;
  models!: Table<StoredModel, string>;
  quotes!: Table<Quote, string>;

  constructor(name = 'printquote') {
    super(name);
    this.version(1).stores({
      settings: 'id',
      machines: 'id, technology',
      materials: 'id, technology',
      qualities: 'id, technology',
      models: 'id, createdAt',
      quotes: 'id, number, updatedAt, status',
    });
  }
}

export const db = new PrintQuoteDB();

const TECH_ORDER: Record<Technology, number> = { FDM: 0, SLA: 1, SLS: 2 };

/** Stable display order: by technology, then by the given key. */
export function sortProfiles<T extends { technology: Technology }>(list: T[], key: (x: T) => string | number): T[] {
  const cmp = (x: string | number, y: string | number) => (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y)));
  return [...list].sort((a, b) => TECH_ORDER[a.technology] - TECH_ORDER[b.technology] || cmp(key(a), key(b)));
}

/** Load everything the app needs at start-up, seeding defaults on first run. */
export async function loadAll(database: PrintQuoteDB = db) {
  return database.transaction('rw', [database.settings, database.machines, database.materials, database.qualities], async () => {
    let settings: AppSettings | undefined = await database.settings.get('app');
    // Installs from before seedVersion existed are version 1; fresh installs get the current set.
    const storedSeedVersion = settings ? (settings.seedVersion ?? 1) : SEED_VERSION;
    let machines = await database.machines.toArray();
    let materials = await database.materials.toArray();
    let qualities = await database.qualities.toArray();
    if (!settings) {
      settings = defaultSettings();
      await database.settings.put(settings);
    } else {
      // Fill fields added in later versions without clobbering the user's values.
      const d = defaultSettings();
      settings = { ...d, ...settings, company: { ...d.company, ...settings.company }, pricing: { ...d.pricing, ...settings.pricing } };
    }
    if (!machines.length && !materials.length && !qualities.length) {
      const seed = seedProfiles();
      machines = seed.machines;
      materials = seed.materials;
      qualities = seed.qualities;
      await database.machines.bulkPut(machines);
      await database.materials.bulkPut(materials);
      await database.qualities.bulkPut(qualities);
    }
    if (storedSeedVersion < 2) {
      // Existing install: add the Bambu Lab H3C (unless already there) and make it the default.
      let h3c = machines.find((m) => m.name === DEFAULT_MACHINE_NAME);
      if (!h3c) {
        h3c = { ...MACHINE_TEMPLATES[0], id: uid() };
        machines = [...machines, h3c];
        await database.machines.put(h3c);
      }
      settings = { ...settings, defaultMachineId: h3c.id };
    }
    if (storedSeedVersion < SEED_VERSION || settings.seedVersion !== SEED_VERSION) {
      settings = { ...settings, seedVersion: SEED_VERSION };
      await database.settings.put(settings);
    }
    machines = sortProfiles(machines, (m) => m.name);
    materials = sortProfiles(materials, (m) => m.name);
    qualities = sortProfiles(qualities, (q) => -q.layerHeight); // coarse (Draft) to fine
    // Primary keys are random UUIDs, so never rely on storage order for defaults.
    const current: AppSettings = settings;
    const next = { ...current };
    const dm = machines.find((m) => m.id === current.defaultMachineId) ?? machines.find((m) => m.name === DEFAULT_MACHINE_NAME) ?? machines[0];
    next.defaultMachineId = dm?.id ?? '';
    if (dm && !materials.some((m) => m.id === current.defaultMaterialId && m.technology === dm.technology)) {
      const ok = materials.filter((m) => m.technology === dm.technology);
      next.defaultMaterialId = (ok.find((m) => m.name === MATERIAL_TEMPLATES[0].name) ?? ok[0])?.id ?? '';
    }
    if (dm && !qualities.some((q) => q.id === current.defaultQualityId && q.technology === dm.technology)) {
      const ok = qualities.filter((q) => q.technology === dm.technology);
      next.defaultQualityId = (ok.find((q) => q.name === 'Standard') ?? ok[0])?.id ?? '';
    }
    if (
      next.defaultMachineId !== current.defaultMachineId ||
      next.defaultMaterialId !== current.defaultMaterialId ||
      next.defaultQualityId !== current.defaultQualityId
    ) {
      settings = next;
      await database.settings.put(settings);
    }
    return { settings, machines, materials, qualities };
  });
}

/** Remove stored meshes no quote references any more. */
export async function pruneOrphanModels(keep: Set<string>, database: PrintQuoteDB = db) {
  const quotes = await database.quotes.toArray();
  const used = new Set(keep);
  for (const q of quotes) for (const l of q.lines) used.add(l.modelId);
  const all = await database.models.toCollection().primaryKeys();
  const orphans = all.filter((id) => !used.has(id));
  if (orphans.length) await database.models.bulkDelete(orphans);
  return orphans.length;
}
