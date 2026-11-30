import Dexie, { type Table } from 'dexie';
import type { AppSettings, MachineProfile, MaterialProfile, QualityPreset, Quote, StoredModel } from '../types';
import { defaultSettings, seedProfiles } from './defaults';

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

/** Load everything the app needs at start-up, seeding defaults on first run. */
export async function loadAll(database: PrintQuoteDB = db) {
  return database.transaction('rw', [database.settings, database.machines, database.materials, database.qualities], async () => {
    let settings = await database.settings.get('app');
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
