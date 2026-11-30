// Pricing engine. Every function here is pure: inputs in, numbers out, no I/O and no
// global state, so the whole engine is unit tested in engine.test.ts.

import type {
  MachineProfile,
  MaterialProfile,
  PricingSettings,
  PrintEstimate,
  QuantityTier,
  Technology,
} from '../../types';

export const HOURS_PER_YEAR = 24 * 365;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const nz = (v: number) => (Number.isFinite(v) ? v : 0);

/** Hourly machine cost: depreciation plus maintenance spread over productive hours, or a manual rate. */
export function machineHourlyRate(m: Pick<
  MachineProfile,
  'rateMode' | 'manualRate' | 'purchasePrice' | 'lifespanYears' | 'maintenancePerYear' | 'utilizationPct'
>): number {
  if (m.rateMode === 'manual') return Math.max(0, nz(m.manualRate));
  const productiveHours = HOURS_PER_YEAR * clamp(nz(m.utilizationPct), 0.1, 100) / 100;
  const depreciationPerYear = Math.max(0, nz(m.purchasePrice)) / Math.max(0.1, nz(m.lifespanYears));
  return (depreciationPerYear + Math.max(0, nz(m.maintenancePerYear))) / productiveHours;
}

/** Material price per gram, whatever unit the user priced it in. */
export function materialPricePerGram(mat: Pick<MaterialProfile, 'priceUnit' | 'price' | 'spoolWeightG' | 'density'>): number {
  const price = Math.max(0, nz(mat.price));
  switch (mat.priceUnit) {
    case 'kg':
      return price / 1000;
    case 'spool':
      return price / Math.max(1, nz(mat.spoolWeightG));
    case 'liter':
      // 1 L = 1000 cm^3, so grams per liter = density * 1000
      return price / (Math.max(0.01, nz(mat.density)) * 1000);
  }
}

/** Highest tier whose minimum quantity is met. Tiers may be unsorted. */
export function tierDiscountPct(tiers: QuantityTier[], quantity: number): number {
  let best = 0;
  let bestMin = -Infinity;
  for (const t of tiers) {
    if (quantity >= t.minQty && t.minQty > bestMin) {
      bestMin = t.minQty;
      best = t.discountPct;
    }
  }
  return clamp(nz(best), 0, 100);
}

/** Turn a cost into a selling price using markup on cost or a target gross margin. */
export function applyMarkup(cost: number, s: Pick<PricingSettings, 'mode' | 'markupPct' | 'marginPct'>): number {
  if (s.mode === 'margin') {
    const margin = clamp(nz(s.marginPct), 0, 95) / 100;
    return cost / (1 - margin);
  }
  return cost * (1 + Math.max(0, nz(s.markupPct)) / 100);
}

/** Expected extra cost from reprints: with failure probability p, you print 1/(1-p) times on average. */
export function failureBuffer(exposedCost: number, failureRatePct: number): number {
  const p = clamp(nz(failureRatePct), 0, 90) / 100;
  return exposedCost * (p / (1 - p));
}

export interface LineCostInput {
  quantity: number;
  technology: Technology;
  estimate: Pick<PrintEstimate, 'timeHours' | 'materialGrams' | 'partsPerBuild' | 'idleMachineHours'>;
  machine: MachineProfile;
  material: MaterialProfile;
  postProcessMinutes: number; // per part
  extraCostPerPart: number;
}

export interface CostCategories {
  material: number;
  machine: number;
  electricity: number;
  consumables: number;
  processing: number; // resin wash/cure consumables per build
  labor: number; // post-processing
  setup: number; // per-line setup labor (amortized over quantity)
  failure: number;
  extras: number;
}

export interface LineCost {
  quantity: number;
  builds: number;
  perPart: CostCategories;
  total: CostCategories;
  cost: number; // total cost for the line
  listPrice: number; // after markup, before quantity discount
  discountPct: number;
  discount: number;
  price: number; // line total after discount
  unitPrice: number;
  machineRate: number;
}

const ZERO: CostCategories = {
  material: 0,
  machine: 0,
  electricity: 0,
  consumables: 0,
  processing: 0,
  labor: 0,
  setup: 0,
  failure: 0,
  extras: 0,
};

export const CATEGORY_LABELS: Record<keyof CostCategories, string> = {
  material: 'Material',
  machine: 'Machine time',
  electricity: 'Electricity',
  consumables: 'Consumables',
  processing: 'Wash & cure',
  labor: 'Post-processing labor',
  setup: 'Setup (amortized)',
  failure: 'Failure buffer',
  extras: 'Hardware & extras',
};

export const sumCategories = (c: CostCategories) =>
  (Object.keys(c) as (keyof CostCategories)[]).reduce((a, k) => a + c[k], 0);

function addCategories(a: CostCategories, b: CostCategories): CostCategories {
  const out = { ...ZERO };
  for (const k of Object.keys(out) as (keyof CostCategories)[]) out[k] = a[k] + b[k];
  return out;
}

function scaleCategories(a: CostCategories, f: number): CostCategories {
  const out = { ...ZERO };
  for (const k of Object.keys(out) as (keyof CostCategories)[]) out[k] = a[k] * f;
  return out;
}

/** Cost and price for one quote line (one model at a given quantity). */
export function priceLine(input: LineCostInput, s: PricingSettings): LineCost {
  const qty = Math.max(1, Math.round(nz(input.quantity)));
  const { estimate, machine, material } = input;
  const partsPerBuild = Math.max(1, Math.round(nz(estimate.partsPerBuild) || 1));
  const builds = Math.ceil(qty / partsPerBuild);
  const machineRate = machineHourlyRate(machine);

  const grams = Math.max(0, nz(estimate.materialGrams)) * (1 + Math.max(0, nz(material.wastePct)) / 100);
  const printHours = Math.max(0, nz(estimate.timeHours));
  const occupiedHours = printHours + Math.max(0, nz(estimate.idleMachineHours));

  const per: CostCategories = { ...ZERO };
  per.material = grams * materialPricePerGram(material);
  per.machine = occupiedHours * machineRate;
  per.electricity = (Math.max(0, nz(machine.powerW)) / 1000) * printHours * Math.max(0, nz(s.electricityRate));
  per.consumables = printHours * Math.max(0, nz(machine.consumablesPerHour));
  per.processing = input.technology === 'SLA' ? (Math.max(0, nz(machine.washCureCost)) * builds) / qty : 0;
  per.labor = (Math.max(0, nz(input.postProcessMinutes)) / 60) * Math.max(0, nz(s.laborRate));
  per.setup = ((Math.max(0, nz(s.setupMinutesPerLine)) / 60) * Math.max(0, nz(s.laborRate)) * builds) / qty;
  // Failures waste material, machine time, power and consumables, not finishing labor.
  per.failure = failureBuffer(per.material + per.machine + per.electricity + per.consumables + per.processing, s.failureRatePct);
  per.extras = Math.max(0, nz(input.extraCostPerPart));

  const total = scaleCategories(per, qty);
  const cost = sumCategories(total);
  const listPrice = applyMarkup(cost, s);
  const discountPct = tierDiscountPct(s.tiers, qty);
  const discount = listPrice * (discountPct / 100);
  const price = listPrice - discount;
  return {
    quantity: qty,
    builds,
    perPart: per,
    total,
    cost,
    listPrice,
    discountPct,
    discount,
    price,
    unitPrice: price / qty,
    machineRate,
  };
}

export interface QuoteOptions {
  rush: boolean;
  shippingOverride: number | null;
}

export interface QuoteTotals {
  lines: LineCost[];
  costByCategory: CostCategories & { jobSetup: number; packaging: number };
  lineSubtotal: number;
  jobSetupPrice: number;
  packagingPrice: number;
  rushAdjustment: number;
  minimumAdjustment: number;
  subtotal: number; // before shipping and tax
  shipping: number;
  taxable: number;
  tax: number;
  total: number;
  totalCost: number; // everything you pay out, including shipping
  profit: number;
  marginPct: number;
  discountTotal: number;
}

/** Roll line prices up into a full quote: job fees, rush, minimum charge, shipping and tax. */
export function priceQuote(lines: LineCost[], s: PricingSettings, opts: QuoteOptions): QuoteTotals {
  const laborRate = Math.max(0, nz(s.laborRate));
  const hasLines = lines.length > 0;
  const jobSetupCost = hasLines ? (Math.max(0, nz(s.setupMinutesPerJob)) / 60) * laborRate : 0;
  const packagingCost = hasLines ? Math.max(0, nz(s.packagingPerJob)) : 0;
  const jobSetupPrice = applyMarkup(jobSetupCost, s);
  const packagingPrice = applyMarkup(packagingCost, s);

  const lineSubtotal = lines.reduce((a, l) => a + l.price, 0);
  const production = lineSubtotal + jobSetupPrice + packagingPrice;
  const rushAdjustment = opts.rush ? production * (Math.max(1, nz(s.rushMultiplier)) - 1) : 0;
  const preMin = production + rushAdjustment;
  const minimumAdjustment = hasLines ? Math.max(0, nz(s.minOrderCharge) - preMin) : 0;
  const subtotal = preMin + minimumAdjustment;

  const shipping = hasLines ? Math.max(0, nz(opts.shippingOverride ?? s.shippingPerJob)) : 0;
  const taxable = subtotal + (s.taxShipping ? shipping : 0);
  const tax = taxable * (Math.max(0, nz(s.taxPct)) / 100);
  const total = subtotal + shipping + tax;

  const lineCats = lines.reduce((a, l) => addCategories(a, l.total), { ...ZERO });
  const costByCategory = { ...lineCats, jobSetup: jobSetupCost, packaging: packagingCost };
  const productionCost = sumCategories(lineCats) + jobSetupCost + packagingCost;
  const totalCost = productionCost + shipping;
  const profit = subtotal - productionCost;
  return {
    lines,
    costByCategory,
    lineSubtotal,
    jobSetupPrice,
    packagingPrice,
    rushAdjustment,
    minimumAdjustment,
    subtotal,
    shipping,
    taxable,
    tax,
    total,
    totalCost,
    profit,
    marginPct: subtotal > 0 ? (profit / subtotal) * 100 : 0,
    discountTotal: lines.reduce((a, l) => a + l.discount, 0),
  };
}

/** Round to the currency's minor unit (2 decimals for most, 0 for JPY, etc.). */
export function roundMoney(value: number, currency: string): number {
  const digits = currencyDigits(currency);
  const f = 10 ** digits;
  return Math.round((value + Number.EPSILON) * f) / f;
}

export function currencyDigits(currency: string): number {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

export function formatMoney(value: number, currency: string, locale?: string): string {
  try {
    return new Intl.NumberFormat(locale || undefined, { style: 'currency', currency }).format(nz(value));
  } catch {
    return `${nz(value).toFixed(2)} ${currency}`;
  }
}
