// Real slicer numbers for quote lines, from one of two places:
// - desktop: a PrusaSlicer, OrcaSlicer or Bambu Studio command line on this computer (Tauri), or
// - server: a slicing endpoint such as EncloSURE's /api/slice, which runs PrusaSlicer headless.
// Either way the estimate is shown first and replaced when the slicer answers.
import type { AppSettings, MachineProfile, MaterialProfile, QualityPreset, QuoteLine, SlicerKind, StoredModel } from '../../types';

export const SLICER_LABEL: Record<SlicerKind, string> = {
  none: 'None (estimate)',
  prusaslicer: 'PrusaSlicer',
  orcaslicer: 'OrcaSlicer',
  bambustudio: 'Bambu Studio',
};

export type SliceBackend = 'desktop' | 'server';

/** Where this machine's parts get sliced automatically, or null for estimate only. */
export function sliceBackend(m: MachineProfile | undefined | null, settings: Pick<AppSettings, 'slicerService'>, desktop: boolean): SliceBackend | null {
  if (!m || m.technology !== 'FDM' || m.slicerAuto === false) return null;
  if (desktop && m.slicerKind !== 'none' && m.slicerPath.trim()) return 'desktop';
  if (settings.slicerService?.enabled && settings.slicerService.url.trim()) return 'server';
  return null;
}

export interface SliceSettings {
  layerHeight: number;
  infillPct: number;
  supports: boolean;
}

/** The line's effective print settings: its overrides, else the quality preset. */
export function effectiveSettings(line: Pick<QuoteLine, 'layerHeight' | 'infillPct' | 'supports'>, quality: QualityPreset): SliceSettings {
  return {
    layerHeight: line.layerHeight ?? quality.layerHeight,
    infillPct: line.infillPct ?? quality.infillPct,
    supports: line.supports ?? quality.supports,
  };
}

const num = (v: number, digits: number) => String(Number(v.toFixed(digits)));

/**
 * Command-line overrides so a desktop slicer uses the line's layer height, infill and supports
 * instead of only what its profile files say. Option names follow each slicer's config keys.
 */
export function overrideArgs(kind: SlicerKind, s: SliceSettings): string[] {
  const lh = num(s.layerHeight, 3);
  const infill = `${num(Math.min(100, Math.max(0, s.infillPct)), 1)}%`;
  switch (kind) {
    case 'prusaslicer':
      return [`--layer-height=${lh}`, `--fill-density=${infill}`, s.supports ? '--support-material' : '--no-support-material'];
    case 'orcaslicer':
    case 'bambustudio':
      return ['--layer_height', lh, '--sparse_infill_density', infill, '--enable_support', s.supports ? '1' : '0'];
    case 'none':
      return [];
  }
}

/**
 * Identifies everything a slice result depends on. A stored result is reused only while the key
 * still matches, so reopening a quote does not re-slice unchanged parts.
 */
export function sliceKey(
  backend: SliceBackend,
  model: Pick<StoredModel, 'id' | 'rotation' | 'sourceUnit'>,
  machine: MachineProfile,
  s: SliceSettings,
  serviceUrl = '',
): string {
  const where =
    backend === 'desktop'
      ? [machine.slicerKind, machine.slicerPath, machine.slicerConfigPath]
      : [serviceUrl, machine.serverPrinter ?? '', machine.buildVolume.x, machine.buildVolume.y];
  return JSON.stringify([
    backend,
    ...where,
    model.id,
    model.rotation.map((v) => Number(v.toFixed(6))),
    model.sourceUnit,
    machine.id,
    num(s.layerHeight, 3),
    num(s.infillPct, 1),
    s.supports,
  ]);
}

/** Grams for our material from the slicer's filament length (the slicer may assume another density). */
export function gramsFromFilament(filamentMm: number, filamentDiameter: number, density: number): number {
  const r = (filamentDiameter || 1.75) / 2;
  return ((filamentMm * Math.PI * r * r) / 1000) * density;
}

// ---- server backend ----

export interface ServerPrinter {
  id: string;
  name: string;
  bed: [number, number];
}

export interface ServerInfo {
  slicer: boolean;
  printers: ServerPrinter[];
  materials: string[];
}

export interface ServerSlice {
  hours: number;
  grams: number | null;
  filament_m: number | null;
  settings: string;
}

const resolveUrl = (url: string) => new URL(url, typeof location !== 'undefined' ? location.href : 'http://localhost/').href;

async function readError(res: Response): Promise<string> {
  try {
    const j = await res.json();
    // FastAPI's default {detail}, or EncloSURE's {ok: false, error}
    return typeof j.detail === 'string' ? j.detail : typeof j.error === 'string' ? j.error : JSON.stringify(j);
  } catch {
    return `${res.status} ${res.statusText}`;
  }
}

/** What the slicing server offers: whether its slicer is installed, and its printer profiles. */
export async function serverInfo(url: string, signal?: AbortSignal): Promise<ServerInfo> {
  const res = await fetch(resolveUrl(url.replace(/\/+$/, '') + '/info'), { signal, credentials: 'same-origin' });
  if (!res.ok) throw new Error(`Slicing server: ${await readError(res)}`);
  return res.json();
}

/** Pick the server material whose name best matches ours (PETG for "PETG HF", PLA by default). */
export function serverMaterial(material: Pick<MaterialProfile, 'name'> | null, available: string[]): string {
  const name = (material?.name ?? '').toLowerCase();
  const hit = available.find((m) => name.includes(m.toLowerCase()));
  return hit ?? (available.includes('PLA') ? 'PLA' : (available[0] ?? 'PLA'));
}

export async function sliceOnServer(
  url: string,
  stl: Uint8Array,
  opts: SliceSettings & { printer: string; bed: [number, number]; height: number; material: string; perimeters: number },
  signal?: AbortSignal,
): Promise<ServerSlice> {
  const q = new URLSearchParams({
    layer: num(opts.layerHeight, 3),
    infill: num(opts.infillPct, 1),
    supports: opts.supports ? '1' : '0',
    material: opts.material,
    perimeters: String(Math.round(opts.perimeters)),
    height: String(Math.round(opts.height)),
  });
  if (opts.printer) q.set('printer', opts.printer);
  else q.set('bed', `${Math.round(opts.bed[0])}x${Math.round(opts.bed[1])}`);
  const res = await fetch(`${resolveUrl(url)}?${q}`, {
    method: 'POST',
    body: stl as BodyInit,
    headers: { 'Content-Type': 'application/octet-stream' },
    credentials: 'same-origin',
    signal,
  });
  if (!res.ok) throw new Error(await readError(res));
  return res.json();
}
