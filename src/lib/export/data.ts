import type { AppSettings, MachineProfile, MaterialProfile, QualityPreset, Quote, StoredModel } from '../../types';
import type { QuoteResult } from '../pricing/quote';
import { roundMoney } from '../pricing/engine';

const csvCell = (v: unknown) => {
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  const s = v === null || v === undefined ? '' : String(v);
  // Neutralize spreadsheet formulas in text cells (CSV injection), then quote when needed.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r']/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export function quoteToCsv(quote: Quote, result: QuoteResult): string {
  const cur = quote.currency;
  const r = (v: number) => roundMoney(v, cur);
  const head = [
    'Quote',
    'Part',
    'File model id',
    'Quantity',
    'Machine',
    'Material',
    'Quality',
    'Layer height (mm)',
    'Infill (%)',
    'Time per part (h)',
    'Material per part (g)',
    'Estimate source',
    'Cost per part',
    'Unit price',
    'Discount (%)',
    'Line total',
    'Currency',
  ];
  const rows = result.lines.map((lr) => [
    quote.number,
    lr.line.name,
    lr.line.modelId,
    lr.line.quantity,
    lr.machine?.name ?? '',
    lr.material?.name ?? '',
    lr.quality?.name ?? '',
    lr.line.layerHeight ?? lr.quality?.layerHeight ?? '',
    lr.machine?.technology === 'FDM' ? (lr.line.infillPct ?? lr.quality?.infillPct ?? '') : '',
    lr.estimate ? lr.estimate.timeHours.toFixed(3) : '',
    lr.estimate ? lr.estimate.materialGrams.toFixed(2) : '',
    lr.estimate?.source ?? '',
    lr.cost ? r(lr.cost.cost / lr.cost.quantity) : '',
    lr.cost ? r(lr.cost.listPrice / lr.cost.quantity) : '',
    lr.cost?.discountPct ?? '',
    lr.cost ? r(lr.cost.price) : '',
    cur,
  ]);
  const t = result.totals;
  const summary: (string | number)[][] = [
    [],
    ['Parts subtotal', r(t.lineSubtotal)],
    ['Setup and handling', r(t.jobSetupPrice + t.packagingPrice)],
    ['Rush adjustment', r(t.rushAdjustment)],
    ['Minimum order adjustment', r(t.minimumAdjustment)],
    ['Shipping', r(t.shipping)],
    ['Tax', r(t.tax)],
    ['Total', r(t.total)],
  ];
  return [head, ...rows, ...summary].map((row) => row.map(csvCell).join(',')).join('\r\n');
}

export function quoteToJson(quote: Quote, result: QuoteResult) {
  return {
    format: 'printquote.quote',
    version: 1,
    exportedAt: new Date().toISOString(),
    quote,
    priced: {
      currency: quote.currency,
      lines: result.lines.map((lr) => ({
        lineId: lr.line.id,
        name: lr.line.name,
        machine: lr.machine?.name,
        material: lr.material?.name,
        quality: lr.quality?.name,
        estimate: lr.estimate,
        cost: lr.cost,
      })),
      totals: { ...result.totals, lines: undefined },
    },
  };
}

// ---- full backup ----

export interface Backup {
  format: 'printquote.backup';
  version: 1;
  exportedAt: string;
  settings: AppSettings;
  machines: MachineProfile[];
  materials: MaterialProfile[];
  qualities: QualityPreset[];
  quotes: Quote[];
  models?: (Omit<StoredModel, 'positions'> & { positions: string })[];
}

export function float32ToBase64(a: Float32Array): string {
  const bytes = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  let s = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(s);
}

export function base64ToFloat32(b64: string): Float32Array {
  const s = atob(b64);
  const bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  return new Float32Array(bytes.buffer);
}

export function makeBackup(data: Omit<Backup, 'format' | 'version' | 'exportedAt' | 'models'>, models?: StoredModel[]): Backup {
  return {
    format: 'printquote.backup',
    version: 1,
    exportedAt: new Date().toISOString(),
    ...data,
    models: models?.map((m) => ({ ...m, positions: float32ToBase64(m.positions) })),
  };
}

export function parseBackup(text: string): { backup: Backup; models: StoredModel[] } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('Not a valid JSON file.');
  }
  const b = raw as Partial<Backup>;
  if (b?.format !== 'printquote.backup') throw new Error('This file is not a PrintQuote backup.');
  if ((b.version ?? 0) > 1) throw new Error('This backup was made by a newer version of PrintQuote.');
  if (!b.settings || !Array.isArray(b.machines) || !Array.isArray(b.materials) || !Array.isArray(b.qualities) || !Array.isArray(b.quotes))
    throw new Error('Backup is missing required sections.');
  const models = (b.models ?? []).map((m) => ({ ...m, positions: base64ToFloat32(m.positions) }));
  return { backup: b as Backup, models };
}
