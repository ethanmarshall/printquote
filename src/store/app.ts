import { create } from 'zustand';
import type { AppSettings, LengthUnit, MachineProfile, MaterialProfile, QualityPreset, Quote, QuoteLine, StoredModel, Technology } from '../types';
import { db, loadAll } from '../lib/db';
import { defaultSettings, uid, DEFAULT_TERMS } from '../lib/defaults';
import { IDENTITY, UNIT_SCALE, flipWinding, quatFromAxisAngle, quatMultiply, quatNormalize, type Quat } from '../lib/geometry/math';
import { detectFormat } from '../lib/geometry/parsers/types';
import { toBinaryStl } from '../lib/geometry/parsers/stl';
import { geometry } from '../workers/client';
import { computeQuote } from '../lib/pricing/quote';
import { renderThumbnail } from '../lib/thumbnail';
import { runSlicer } from '../lib/platform';

export type View = 'quote' | 'history' | 'settings';
export type ProfileKind = 'machines' | 'materials' | 'qualities';

export interface ModelRuntime {
  status: 'parsing' | 'analyzing' | 'ready' | 'error';
  progress: number;
  label?: string;
  error?: string;
  oriented?: Float32Array;
  overhang?: Uint8Array;
  token: number;
}

export interface Toast {
  id: string;
  kind: 'info' | 'success' | 'error';
  text: string;
  action?: { label: string; run: () => void };
}

export interface ImportItem {
  name: string;
  buffer: ArrayBuffer;
}

interface State {
  ready: boolean;
  settings: AppSettings;
  machines: MachineProfile[];
  materials: MaterialProfile[];
  qualities: QualityPreset[];
  quote: Quote;
  quotePersisted: boolean;
  models: Record<string, StoredModel>;
  runtime: Record<string, ModelRuntime>;
  selectedLineId: string | null;
  view: View;
  settingsTab: string;
  toasts: Toast[];
}

interface Actions {
  init(): Promise<void>;
  setView(v: View, tab?: string): void;
  toast(t: Omit<Toast, 'id'>, ms?: number): void;
  dismissToast(id: string): void;
  // settings and profiles
  updateSettings(patch: Partial<AppSettings>): Promise<void>;
  upsertProfile(kind: ProfileKind, item: MachineProfile | MaterialProfile | QualityPreset): Promise<void>;
  deleteProfile(kind: ProfileKind, id: string): Promise<void>;
  replaceAll(data: { settings: AppSettings; machines: MachineProfile[]; materials: MaterialProfile[]; qualities: QualityPreset[] }): Promise<void>;
  // quote
  newQuote(): Promise<void>;
  updateQuote(patch: Partial<Quote>): void;
  loadQuote(id: string): Promise<void>;
  duplicateQuote(id: string): Promise<void>;
  deleteQuote(id: string): Promise<void>;
  persistNow(): Promise<void>;
  // lines and models
  importFiles(items: ImportItem[]): Promise<void>;
  selectLine(id: string | null): void;
  updateLine(id: string, patch: Partial<QuoteLine>): void;
  removeLine(id: string): void;
  duplicateLine(id: string): void;
  analyzeModel(modelId: string): Promise<void>;
  reanalyzeAll(): void;
  rotateModel(modelId: string, axis: 'x' | 'y' | 'z', degrees: number): void;
  resetOrientation(modelId: string): void;
  layFlat(modelId: string): Promise<void>;
  autoOrient(modelId: string, buildVolume: { x: number; y: number; z: number } | null): Promise<void>;
  setModelUnit(modelId: string, unit: LengthUnit): void;
  fixNormals(modelId: string): void;
  sliceLine(lineId: string): Promise<void>;
}

export type AppStore = State & Actions;

const today = () => new Date().toISOString().slice(0, 10);
const addDays = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);

function blankQuote(settings: AppSettings): Quote {
  return {
    id: uid(),
    number: `${settings.quotePrefix}${settings.nextQuoteNumber}`,
    status: 'draft',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    validUntil: addDays(settings.validityDays),
    customer: { name: '', company: '', email: '', phone: '', address: '' },
    lines: [],
    rush: false,
    shipping: null,
    notes: '',
    terms: settings.defaultTerms || DEFAULT_TERMS,
    totalSnapshot: 0,
    currency: settings.pricing.currency,
  };
}

/** Pick a profile compatible with the technology, preferring the given id, then the default. */
function pickCompatible<T extends { id: string; technology: Technology; name?: string }>(
  list: T[],
  tech: Technology,
  preferId: string,
  defaultId: string,
  preferName?: string,
): string {
  const ok = list.filter((x) => x.technology === tech);
  return (
    ok.find((x) => x.id === preferId)?.id ??
    (preferName ? ok.find((x) => x.name === preferName)?.id : undefined) ??
    ok.find((x) => x.id === defaultId)?.id ??
    ok.find((x) => x.name === 'Standard')?.id ??
    ok[0]?.id ??
    ''
  );
}

let persistTimer: ReturnType<typeof setTimeout> | null = null;
let initPromise: Promise<void> | null = null;

export const useApp = create<AppStore>((set, get) => {
  const setRuntime = (modelId: string, patch: Partial<ModelRuntime>) =>
    set((s) => ({ runtime: { ...s.runtime, [modelId]: { ...(s.runtime[modelId] ?? { status: 'parsing', progress: 0, token: 0 }), ...patch } } }));

  const saveModel = async (m: StoredModel) => {
    set((s) => ({ models: { ...s.models, [m.id]: m } }));
    await db.models.put(m);
  };

  const schedulePersist = () => {
    if (persistTimer) clearTimeout(persistTimer);
    persistTimer = setTimeout(() => void get().persistNow(), 400);
  };

  const setQuote = (fn: (q: Quote) => Quote) => {
    set((s) => ({ quote: fn(s.quote) }));
    schedulePersist();
  };

  // The number is reserved when the quote is first saved, so empty drafts never burn numbers.
  const startBlank = () => set({ quote: blankQuote(get().settings), quotePersisted: false, models: {}, runtime: {}, selectedLineId: null, view: 'quote' });

  const linesForModel = (modelId: string) => get().quote.lines.filter((l) => l.modelId === modelId);

  const defaultLine = (modelId: string, name: string): QuoteLine => {
    const { settings, machines, materials, qualities } = get();
    const machine = machines.find((m) => m.id === settings.defaultMachineId) ?? machines[0];
    const tech = machine?.technology ?? 'FDM';
    return {
      id: uid(),
      modelId,
      name,
      quantity: 1,
      machineId: machine?.id ?? '',
      materialId: pickCompatible(materials, tech, settings.defaultMaterialId, settings.defaultMaterialId),
      qualityId: pickCompatible(qualities, tech, settings.defaultQualityId, settings.defaultQualityId),
      infillPct: null,
      layerHeight: null,
      supports: null,
      postProcessMinutes: settings.pricing.postProcessMinutesPerPart,
      extraCost: 0,
      notes: '',
      analysis: null,
      slicer: null,
    };
  };

  const setRotation = async (modelId: string, rotation: Quat) => {
    const m = get().models[modelId];
    if (!m) return;
    await saveModel({ ...m, rotation: quatNormalize(rotation) });
    for (const l of linesForModel(modelId)) get().updateLine(l.id, { slicer: null });
    await get().analyzeModel(modelId);
  };

  return {
    ready: false,
    settings: defaultSettings(),
    machines: [],
    materials: [],
    qualities: [],
    quote: blankQuote(defaultSettings()),
    quotePersisted: false,
    models: {},
    runtime: {},
    selectedLineId: null,
    view: 'quote',
    settingsTab: 'company',
    toasts: [],

    init() {
      // Idempotent: React StrictMode runs effects twice in development, and a second run must not
      // reload the draft over a quote the user has already started editing.
      initPromise ??= (async () => {
        const data = await loadAll();
        set({ ...data });
        // Resume the most recently edited draft so a reload never loses work.
        const last = await db.quotes.orderBy('updatedAt').last();
        if (last && last.status === 'draft') await get().loadQuote(last.id);
        else startBlank();
        set({ ready: true });
      })();
      return initPromise;
    },

    setView(view, tab) {
      set(tab ? { view, settingsTab: tab } : { view });
    },

    toast(t, ms = 4500) {
      const id = uid();
      set((s) => ({ toasts: [...s.toasts, { ...t, id }] }));
      if (ms > 0) setTimeout(() => get().dismissToast(id), ms);
    },
    dismissToast(id) {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    },

    async updateSettings(patch) {
      const prev = get().settings;
      const next: AppSettings = { ...prev, ...patch, id: 'app' };
      set({ settings: next });
      await db.settings.put(next);
      if (patch.overhangAngle !== undefined && patch.overhangAngle !== prev.overhangAngle) get().reanalyzeAll();
    },

    async upsertProfile(kind, item) {
      const list = get()[kind] as { id: string }[];
      const exists = list.some((x) => x.id === item.id);
      const nextList = exists ? list.map((x) => (x.id === item.id ? item : x)) : [...list, item];
      set({ [kind]: nextList } as Partial<State>);
      await (db[kind] as unknown as { put(x: unknown): Promise<unknown> }).put(item);
    },

    async deleteProfile(kind, id) {
      const list = get()[kind] as { id: string }[];
      if (list.length <= 1) {
        get().toast({ kind: 'error', text: 'Keep at least one profile.' });
        return;
      }
      set({ [kind]: list.filter((x) => x.id !== id) } as Partial<State>);
      await db[kind].delete(id);
    },

    async replaceAll(data) {
      await db.transaction('rw', [db.settings, db.machines, db.materials, db.qualities], async () => {
        await Promise.all([db.machines.clear(), db.materials.clear(), db.qualities.clear()]);
        await db.settings.put(data.settings);
        await db.machines.bulkPut(data.machines);
        await db.materials.bulkPut(data.materials);
        await db.qualities.bulkPut(data.qualities);
      });
      set({ settings: data.settings, machines: data.machines, materials: data.materials, qualities: data.qualities });
    },

    async newQuote() {
      // Save pending edits first; that may also reserve the current quote's number.
      await get().persistNow();
      startBlank();
    },

    updateQuote(patch) {
      setQuote((q) => ({ ...q, ...patch }));
    },

    async loadQuote(id) {
      if (get().quote.id !== id) await get().persistNow();
      const q = await db.quotes.get(id);
      if (!q) return;
      const ids = [...new Set(q.lines.map((l) => l.modelId))];
      const found = await db.models.bulkGet(ids);
      const models: Record<string, StoredModel> = {};
      const runtime: Record<string, ModelRuntime> = {};
      found.forEach((m, i) => {
        if (m) {
          models[m.id] = m;
          runtime[m.id] = { status: 'analyzing', progress: 0, token: 0 };
        } else runtime[ids[i]] = { status: 'error', progress: 0, error: 'Model data not found (backup restored without models?)', token: 0 };
      });
      set({ quote: q, quotePersisted: true, models, runtime, selectedLineId: q.lines[0]?.id ?? null, view: 'quote' });
      for (const m of Object.values(models)) void get().analyzeModel(m.id);
    },

    async duplicateQuote(id) {
      await get().persistNow();
      const q = await db.quotes.get(id);
      if (!q) return;
      const s = get().settings;
      const copy: Quote = {
        ...q,
        id: uid(),
        number: `${s.quotePrefix}${s.nextQuoteNumber}`,
        status: 'draft',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        validUntil: addDays(s.validityDays),
        lines: q.lines.map((l) => ({ ...l, id: uid() })),
      };
      await db.quotes.put(copy);
      await get().updateSettings({ nextQuoteNumber: s.nextQuoteNumber + 1 });
      get().toast({ kind: 'success', text: `Duplicated as ${copy.number}` });
      await get().loadQuote(copy.id);
    },

    async deleteQuote(id) {
      if (get().quote.id === id) {
        // Drop pending autosave so the deleted quote is not written back.
        if (persistTimer) clearTimeout(persistTimer);
        persistTimer = null;
        await db.quotes.delete(id);
        startBlank();
      } else await db.quotes.delete(id);
    },

    async persistNow() {
      if (persistTimer) {
        clearTimeout(persistTimer);
        persistTimer = null;
      }
      const { quote: live, quotePersisted, settings, machines, materials, qualities, models } = get();
      // Lines whose file is still being parsed have no stored mesh yet. Leave them out, so a
      // reload in the middle of an import never restores a part without its model.
      const quote = { ...live, lines: live.lines.filter((l) => models[l.modelId]) };
      if (!quotePersisted && quote.lines.length === 0 && !quote.customer.name && !quote.notes) return;
      const total = computeQuote(quote, settings, { machines, materials, qualities }).totals.total;
      const saved = { ...quote, updatedAt: Date.now(), totalSnapshot: total, currency: settings.pricing.currency };
      await db.quotes.put(saved);
      if (!quotePersisted && quote.number === `${settings.quotePrefix}${settings.nextQuoteNumber}`) {
        await get().updateSettings({ nextQuoteNumber: settings.nextQuoteNumber + 1 });
      }
      set({ quotePersisted: true });
    },

    async importFiles(items) {
      const { settings } = get();
      const tasks = items.map(async (item) => {
        const format = detectFormat(item.name);
        if (!format) {
          get().toast({ kind: 'error', text: `${item.name}: unsupported file type.` });
          return;
        }
        const modelId = uid();
        const name = item.name.replace(/\.[^.]+$/, '');
        const line = defaultLine(modelId, name);
        setRuntime(modelId, { status: 'parsing', progress: 0, label: 'Queued' });
        setQuote((q) => ({ ...q, lines: [...q.lines, line] }));
        if (!get().selectedLineId) set({ selectedLineId: line.id });
        try {
          const parsed = await geometry.run<'parsed'>(
            { type: 'parse', format, buffer: item.buffer },
            { transfer: [item.buffer], onProgress: (f, label) => setRuntime(modelId, { progress: f, label }) },
          );
          const model: StoredModel = {
            id: modelId,
            name,
            fileName: item.name,
            format,
            sourceUnit: parsed.unit ?? settings.defaultUnit,
            detectedUnit: parsed.unit,
            rawMaxDim: parsed.rawMaxDim,
            warnings: parsed.warnings,
            positions: parsed.positions,
            rotation: [...IDENTITY] as Quat,
            thumbnail: '',
            createdAt: Date.now(),
          };
          await saveModel(model);
          await get().analyzeModel(modelId);
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          setRuntime(modelId, { status: 'error', error: msg });
          get().toast({ kind: 'error', text: `${item.name}: ${msg}` }, 8000);
        }
      });
      await Promise.all(tasks);
    },

    selectLine(id) {
      set({ selectedLineId: id });
    },

    updateLine(id, patch) {
      const { machines, materials, qualities } = get();
      setQuote((q) => ({
        ...q,
        lines: q.lines.map((l) => {
          if (l.id !== id) return l;
          const next = { ...l, ...patch };
          if (patch.machineId && patch.machineId !== l.machineId) {
            const tech = machines.find((m) => m.id === patch.machineId)?.technology;
            if (tech) {
              const oldMat = materials.find((m) => m.id === l.materialId);
              const oldQ = qualities.find((x) => x.id === l.qualityId);
              next.materialId = pickCompatible(materials, tech, next.materialId, get().settings.defaultMaterialId);
              next.qualityId = pickCompatible(qualities, tech, next.qualityId, get().settings.defaultQualityId, oldQ?.name);
              if (oldMat?.technology !== tech) next.infillPct = null;
              if (oldQ?.technology !== tech) next.layerHeight = null;
            }
          }
          const slicerKeys: (keyof QuoteLine)[] = ['machineId', 'materialId', 'qualityId', 'infillPct', 'layerHeight', 'supports'];
          if (!('slicer' in patch) && slicerKeys.some((k) => k in patch && patch[k] !== l[k])) next.slicer = null;
          if ('quantity' in patch) next.quantity = Math.max(1, Math.round(Number(patch.quantity) || 1));
          return next;
        }),
      }));
    },

    removeLine(id) {
      const line = get().quote.lines.find((l) => l.id === id);
      setQuote((q) => ({ ...q, lines: q.lines.filter((l) => l.id !== id) }));
      if (get().selectedLineId === id) set({ selectedLineId: get().quote.lines[0]?.id ?? null });
      if (line && !linesForModel(line.modelId).length) {
        set((s) => {
          const { [line.modelId]: _model, ...models } = s.models;
          const { [line.modelId]: _rt, ...runtime } = s.runtime;
          return { models, runtime };
        });
      }
    },

    duplicateLine(id) {
      const line = get().quote.lines.find((l) => l.id === id);
      if (!line) return;
      const copy = { ...line, id: uid(), name: `${line.name} (copy)` };
      setQuote((q) => {
        const i = q.lines.findIndex((l) => l.id === id);
        const lines = [...q.lines];
        lines.splice(i + 1, 0, copy);
        return { ...q, lines };
      });
      set({ selectedLineId: copy.id });
    },

    async analyzeModel(modelId) {
      const m = get().models[modelId];
      if (!m) return;
      const token = (get().runtime[modelId]?.token ?? 0) + 1;
      setRuntime(modelId, { status: 'analyzing', progress: 0, label: 'Analyzing', error: undefined, token });
      try {
        const res = await geometry.run<'analyzed'>(
          {
            type: 'analyze',
            positions: m.positions.slice(),
            scale: UNIT_SCALE[m.sourceUnit],
            rotation: m.rotation,
            overhangAngle: get().settings.overhangAngle,
            rawMaxDim: m.rawMaxDim,
          },
          {
            onProgress: (f, label) => {
              if (get().runtime[modelId]?.token === token) setRuntime(modelId, { progress: f, label });
            },
          },
        );
        if (get().runtime[modelId]?.token !== token) return; // superseded by a newer request
        setRuntime(modelId, { status: 'ready', progress: 1, oriented: res.positions, overhang: res.overhang, label: undefined });
        const lines = linesForModel(modelId);
        if (lines.length) {
          set((s) => ({ quote: { ...s.quote, lines: s.quote.lines.map((l) => (l.modelId === modelId ? { ...l, analysis: res.analysis } : l)) } }));
          schedulePersist();
        }
        const thumb = renderThumbnail(res.positions);
        if (thumb && get().models[modelId]) await saveModel({ ...get().models[modelId], thumbnail: thumb });
      } catch (e) {
        if (get().runtime[modelId]?.token !== token) return;
        setRuntime(modelId, { status: 'error', error: e instanceof Error ? e.message : String(e) });
      }
    },

    reanalyzeAll() {
      for (const id of Object.keys(get().models)) void get().analyzeModel(id);
    },

    rotateModel(modelId, axis, degrees) {
      const m = get().models[modelId];
      if (!m) return;
      const v = { x: axis === 'x' ? 1 : 0, y: axis === 'y' ? 1 : 0, z: axis === 'z' ? 1 : 0 };
      void setRotation(modelId, quatMultiply(quatFromAxisAngle(v, (degrees * Math.PI) / 180), m.rotation));
    },

    resetOrientation(modelId) {
      void setRotation(modelId, [...IDENTITY] as Quat);
    },

    async layFlat(modelId) {
      const m = get().models[modelId];
      if (!m) return;
      const r = await geometry.run<'rotation'>({ type: 'layFlat', positions: m.positions.slice(), scale: UNIT_SCALE[m.sourceUnit] });
      await setRotation(modelId, r.rotation);
    },

    async autoOrient(modelId, buildVolume) {
      const m = get().models[modelId];
      if (!m) return;
      setRuntime(modelId, { status: 'analyzing', progress: 0, label: 'Searching orientations' });
      try {
        const r = await geometry.run<'rotation'>(
          { type: 'autoOrient', positions: m.positions.slice(), scale: UNIT_SCALE[m.sourceUnit], overhangAngle: get().settings.overhangAngle, buildVolume },
          { onProgress: (f, label) => setRuntime(modelId, { progress: f, label }) },
        );
        await setRotation(modelId, r.rotation);
        get().toast({ kind: 'success', text: 'Oriented for least support.' });
      } catch (e) {
        setRuntime(modelId, { status: 'error', error: e instanceof Error ? e.message : String(e) });
      }
    },

    setModelUnit(modelId, unit) {
      const m = get().models[modelId];
      if (!m || m.sourceUnit === unit) return;
      void saveModel({ ...m, sourceUnit: unit }).then(() => {
        for (const l of linesForModel(modelId)) get().updateLine(l.id, { slicer: null });
        return get().analyzeModel(modelId);
      });
    },

    fixNormals(modelId) {
      const m = get().models[modelId];
      if (!m) return;
      void saveModel({ ...m, positions: flipWinding(m.positions.slice()) }).then(() => get().analyzeModel(modelId));
    },

    async sliceLine(lineId) {
      const line = get().quote.lines.find((l) => l.id === lineId);
      if (!line) return;
      const machine = get().machines.find((m) => m.id === line.machineId);
      const oriented = get().runtime[line.modelId]?.oriented;
      if (!machine || machine.slicerKind === 'none' || !machine.slicerPath) {
        get().toast({ kind: 'error', text: 'Set a slicer CLI path on this machine first (Settings, Machines).' });
        return;
      }
      if (!oriented) return;
      try {
        get().toast({ kind: 'info', text: 'Slicing with ' + (machine.slicerKind === 'prusaslicer' ? 'PrusaSlicer' : 'OrcaSlicer') + '...' }, 2500);
        const r = await runSlicer(machine.slicerKind, machine.slicerPath, machine.slicerConfigPath, toBinaryStl(oriented));
        get().updateLine(lineId, { slicer: { timeHours: r.timeHours, materialGrams: r.materialGrams } });
        get().toast({ kind: 'success', text: 'Slicer numbers applied.' });
      } catch (e) {
        get().toast({ kind: 'error', text: `Slicer failed, using the estimate instead. ${e instanceof Error ? e.message : String(e)}` }, 9000);
      }
    },
  };
});

export { today };
