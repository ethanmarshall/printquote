// Glue between quote lines, profiles, the print estimator and the pricing engine.
import type { AppSettings, MachineProfile, MaterialProfile, PrintEstimate, QualityPreset, Quote, QuoteLine } from '../../types';
import { estimatePrint } from '../geometry/estimate';
import { priceLine, priceQuote, type LineCost, type QuoteTotals } from './engine';
import { gramsFromFilament } from '../slicer';

export interface Profiles {
  machines: MachineProfile[];
  materials: MaterialProfile[];
  qualities: QualityPreset[];
}

export interface LineResult {
  line: QuoteLine;
  machine: MachineProfile | null;
  material: MaterialProfile | null;
  quality: QualityPreset | null;
  estimate: PrintEstimate | null;
  cost: LineCost | null;
  warnings: string[];
}

export interface QuoteResult {
  lines: LineResult[];
  totals: QuoteTotals;
}

export function resolveLine(line: QuoteLine, p: Profiles) {
  return {
    machine: p.machines.find((m) => m.id === line.machineId) ?? null,
    material: p.materials.find((m) => m.id === line.materialId) ?? null,
    quality: p.qualities.find((q) => q.id === line.qualityId) ?? null,
  };
}

export function fitsBuildVolume(size: { x: number; y: number; z: number }, bv: { x: number; y: number; z: number }) {
  return size.z <= bv.z && ((size.x <= bv.x && size.y <= bv.y) || (size.y <= bv.x && size.x <= bv.y));
}

export function computeLine(line: QuoteLine, settings: AppSettings, p: Profiles): LineResult {
  const { machine, material, quality } = resolveLine(line, p);
  const warnings: string[] = [];
  if (!machine) warnings.push('Select a machine.');
  if (!material) warnings.push('Select a material.');
  if (!quality) warnings.push('Select a quality preset.');
  if (machine && material && material.technology !== machine.technology)
    warnings.push(`${material.name} is a ${material.technology} material but the machine is ${machine.technology}.`);
  if (machine && quality && quality.technology !== machine.technology) warnings.push(`Quality preset "${quality.name}" is for ${quality.technology}.`);
  if (!line.analysis || !machine || !material || !quality) return { line, machine, material, quality, estimate: null, cost: null, warnings };
  if (!fitsBuildVolume(line.analysis.bbox.size, machine.buildVolume)) warnings.push(`Part exceeds the ${machine.name} build volume.`);

  let estimate = estimatePrint(
    line.analysis,
    machine,
    material,
    quality,
    { infillPct: line.infillPct, layerHeight: line.layerHeight, supports: line.supports },
    line.quantity,
  );
  if (line.slicer && machine.technology === 'FDM') {
    const sl = line.slicer;
    // Prefer filament length: the slicer may assume a different density than this material.
    const grams = sl.filamentMm ? gramsFromFilament(sl.filamentMm, machine.filamentDiameter, material.density) : sl.materialGrams;
    const cm3 = grams / material.density;
    estimate = {
      ...estimate,
      source: 'slicer',
      timeHours: sl.timeHours,
      materialGrams: grams,
      materialCm3: cm3,
      filamentMeters: sl.filamentMm ? sl.filamentMm / 1000 : (cm3 * 1000) / (Math.PI * (machine.filamentDiameter / 2) ** 2) / 1000,
    };
  }
  const cost = priceLine(
    {
      quantity: line.quantity,
      technology: machine.technology,
      estimate,
      machine,
      material,
      postProcessMinutes: line.postProcessMinutes,
      extraCostPerPart: line.extraCost,
    },
    settings.pricing,
  );
  return { line, machine, material, quality, estimate, cost, warnings };
}

export function computeQuote(quote: Pick<Quote, 'lines' | 'rush' | 'shipping'>, settings: AppSettings, p: Profiles): QuoteResult {
  const lines = quote.lines.map((l) => computeLine(l, settings, p));
  const totals = priceQuote(
    lines.flatMap((l) => (l.cost ? [l.cost] : [])),
    settings.pricing,
    { rush: quote.rush, shippingOverride: quote.shipping },
  );
  return { lines, totals };
}
