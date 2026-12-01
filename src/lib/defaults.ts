import type { AppSettings, MachineProfile, MaterialProfile, QualityPreset, Technology } from '../types';

export const uid = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

const baseMachine: Omit<MachineProfile, 'id' | 'name' | 'technology' | 'buildVolume'> = {
  powerW: 120,
  rateMode: 'calculated',
  purchasePrice: 1200,
  lifespanYears: 3,
  maintenancePerYear: 150,
  utilizationPct: 40,
  manualRate: 2,
  consumablesPerHour: 0.1,
  timeCalibration: 1,
  materialCalibration: 1,
  filamentDiameter: 1.75,
  perimeterSpeed: 150,
  infillSpeed: 250,
  supportSpeed: 150,
  travelSpeed: 400,
  acceleration: 8000,
  maxVolumetricFlow: 22,
  travelOverheadPct: 15,
  layerChangeSec: 0.8,
  layerExposureSec: 2.2,
  bottomLayers: 6,
  bottomExposureSec: 30,
  liftSec: 5,
  washCureMinutes: 20,
  washCureCost: 1.5,
  recoatSec: 10,
  scanRateCm3PerHour: 60,
  packingDensityPct: 12,
  coolDownHours: 6,
  slicerKind: 'none',
  slicerAuto: true,
  slicerPath: '',
  slicerConfigPath: '',
};

/** Name of the built-in default printer. */
export const DEFAULT_MACHINE_NAME = 'Bambu Lab H3C';

/**
 * Bump when built-in profiles change in a way existing installs should receive.
 * 1: original set. 2: Bambu Lab H3C added and made the default printer.
 */
export const SEED_VERSION = 2;

/** Machine templates offered in the setup wizard and the "add machine" menu. The first is the default. */
export const MACHINE_TEMPLATES: Omit<MachineProfile, 'id'>[] = [
  {
    // Bambu Lab H3C (launched Nov 3, 2026): 330 x 320 x 325 mm, 40 mm³/s max flow, 25,000 mm/s²
    // max acceleration, about 240 W steady state printing PLA, $2,499 US with AMS 3H.
    // Acceleration is set to a typical print value, not the advertised maximum, because the
    // estimator uses it for every move.
    ...baseMachine,
    name: DEFAULT_MACHINE_NAME,
    technology: 'FDM',
    serverPrinter: 'bambu-h3c',
    buildVolume: { x: 330, y: 320, z: 325 },
    powerW: 240,
    purchasePrice: 2499,
    lifespanYears: 3,
    maintenancePerYear: 250,
    utilizationPct: 40,
    consumablesPerHour: 0.12,
    perimeterSpeed: 200,
    infillSpeed: 300,
    supportSpeed: 200,
    travelSpeed: 1000,
    acceleration: 12000,
    maxVolumetricFlow: 40,
    travelOverheadPct: 12,
    layerChangeSec: 0.8,
  },
  {
    ...baseMachine,
    name: 'CoreXY FDM (256 mm, fast)',
    technology: 'FDM',
    buildVolume: { x: 256, y: 256, z: 256 },
  },
  {
    ...baseMachine,
    name: 'Bed-slinger FDM (250 x 210 mm)',
    technology: 'FDM',
    buildVolume: { x: 250, y: 210, z: 220 },
    powerW: 80,
    purchasePrice: 900,
    perimeterSpeed: 120,
    infillSpeed: 180,
    supportSpeed: 100,
    travelSpeed: 250,
    acceleration: 3000,
    maxVolumetricFlow: 15,
  },
  {
    ...baseMachine,
    name: 'Large-format FDM (350 mm)',
    technology: 'FDM',
    buildVolume: { x: 350, y: 350, z: 350 },
    powerW: 200,
    purchasePrice: 2500,
    perimeterSpeed: 120,
    infillSpeed: 200,
    acceleration: 5000,
    maxVolumetricFlow: 30,
  },
  {
    ...baseMachine,
    name: 'MSLA resin (218 x 123 mm)',
    technology: 'SLA',
    buildVolume: { x: 218, y: 123, z: 260 },
    powerW: 70,
    purchasePrice: 450,
    lifespanYears: 2,
    maintenancePerYear: 120,
    utilizationPct: 30,
    consumablesPerHour: 0.2,
  },
  {
    ...baseMachine,
    name: 'Benchtop SLS (165 x 165 mm)',
    technology: 'SLS',
    buildVolume: { x: 165, y: 165, z: 300 },
    powerW: 1000,
    purchasePrice: 30000,
    lifespanYears: 5,
    maintenancePerYear: 3000,
    utilizationPct: 50,
    consumablesPerHour: 0.6,
  },
];

export const MATERIAL_TEMPLATES: Omit<MaterialProfile, 'id'>[] = [
  { name: 'PLA', technology: 'FDM', priceUnit: 'spool', price: 22, spoolWeightG: 1000, density: 1.24, wastePct: 5, color: '#e5e7eb' },
  { name: 'PETG', technology: 'FDM', priceUnit: 'spool', price: 24, spoolWeightG: 1000, density: 1.27, wastePct: 6, color: '#60a5fa' },
  { name: 'ASA', technology: 'FDM', priceUnit: 'spool', price: 28, spoolWeightG: 1000, density: 1.07, wastePct: 7, color: '#f97316' },
  { name: 'TPU 95A', technology: 'FDM', priceUnit: 'spool', price: 35, spoolWeightG: 1000, density: 1.21, wastePct: 8, color: '#a3e635' },
  { name: 'PA-CF (nylon carbon)', technology: 'FDM', priceUnit: 'kg', price: 70, spoolWeightG: 1000, density: 1.2, wastePct: 6, color: '#374151' },
  { name: 'Standard resin', technology: 'SLA', priceUnit: 'liter', price: 35, spoolWeightG: 1000, density: 1.1, wastePct: 8, color: '#94a3b8' },
  { name: 'Tough resin', technology: 'SLA', priceUnit: 'liter', price: 60, spoolWeightG: 1000, density: 1.15, wastePct: 8, color: '#fbbf24' },
  { name: 'PA12 powder', technology: 'SLS', priceUnit: 'kg', price: 120, spoolWeightG: 1000, density: 1.01, wastePct: 30, color: '#d6d3d1' },
];

export const QUALITY_TEMPLATES: Omit<QualityPreset, 'id'>[] = [
  {
    name: 'Draft',
    technology: 'FDM',
    layerHeight: 0.28,
    lineWidth: 0.45,
    perimeters: 2,
    topLayers: 3,
    bottomLayers: 3,
    infillPct: 10,
    infillPattern: 'grid',
    speedFactor: 1,
    supports: true,
    supportDensityPct: 12,
  },
  {
    name: 'Standard',
    technology: 'FDM',
    layerHeight: 0.2,
    lineWidth: 0.42,
    perimeters: 3,
    topLayers: 5,
    bottomLayers: 4,
    infillPct: 15,
    infillPattern: 'gyroid',
    speedFactor: 1,
    supports: true,
    supportDensityPct: 15,
  },
  {
    name: 'Fine',
    technology: 'FDM',
    layerHeight: 0.12,
    lineWidth: 0.4,
    perimeters: 3,
    topLayers: 7,
    bottomLayers: 5,
    infillPct: 20,
    infillPattern: 'gyroid',
    speedFactor: 0.8,
    supports: true,
    supportDensityPct: 15,
  },
  {
    name: 'Draft',
    technology: 'SLA',
    layerHeight: 0.1,
    lineWidth: 0,
    perimeters: 0,
    topLayers: 0,
    bottomLayers: 0,
    infillPct: 100,
    infillPattern: 'grid',
    speedFactor: 1,
    supports: true,
    supportDensityPct: 6,
  },
  {
    name: 'Standard',
    technology: 'SLA',
    layerHeight: 0.05,
    lineWidth: 0,
    perimeters: 0,
    topLayers: 0,
    bottomLayers: 0,
    infillPct: 100,
    infillPattern: 'grid',
    speedFactor: 1,
    supports: true,
    supportDensityPct: 8,
  },
  {
    name: 'Fine',
    technology: 'SLA',
    layerHeight: 0.025,
    lineWidth: 0,
    perimeters: 0,
    topLayers: 0,
    bottomLayers: 0,
    infillPct: 100,
    infillPattern: 'grid',
    speedFactor: 1,
    supports: true,
    supportDensityPct: 8,
  },
  {
    name: 'Draft',
    technology: 'SLS',
    layerHeight: 0.15,
    lineWidth: 0,
    perimeters: 0,
    topLayers: 0,
    bottomLayers: 0,
    infillPct: 100,
    infillPattern: 'grid',
    speedFactor: 1,
    supports: false,
    supportDensityPct: 0,
  },
  {
    name: 'Standard',
    technology: 'SLS',
    layerHeight: 0.11,
    lineWidth: 0,
    perimeters: 0,
    topLayers: 0,
    bottomLayers: 0,
    infillPct: 100,
    infillPattern: 'grid',
    speedFactor: 1,
    supports: false,
    supportDensityPct: 0,
  },
  {
    name: 'Fine',
    technology: 'SLS',
    layerHeight: 0.08,
    lineWidth: 0,
    perimeters: 0,
    topLayers: 0,
    bottomLayers: 0,
    infillPct: 100,
    infillPattern: 'grid',
    speedFactor: 1,
    supports: false,
    supportDensityPct: 0,
  },
];

export const DEFAULT_TERMS = [
  'Prices are based on the files supplied. Changes to geometry, material or quantity may change the price.',
  'Lead time starts when payment and final files are received.',
  'Printed parts have normal layer lines and support marks unless finishing is quoted.',
  'Dimensional tolerance is typically +/- 0.3 mm or 0.5%, whichever is greater.',
].join('\n');

function guessLocale(): string {
  try {
    return (typeof navigator !== 'undefined' && navigator.language) || 'en-US';
  } catch {
    return 'en-US';
  }
}

export function defaultSettings(): AppSettings {
  return {
    id: 'app',
    onboarded: false,
    company: {
      name: 'My Print Shop',
      address: '',
      email: '',
      phone: '',
      website: '',
      taxId: '',
      logoDataUrl: '',
      brandColor: '#0f766e',
    },
    pricing: {
      currency: 'USD',
      locale: guessLocale(),
      mode: 'markup',
      markupPct: 60,
      marginPct: 40,
      taxPct: 0,
      taxLabel: 'Sales tax',
      taxShipping: false,
      minOrderCharge: 15,
      rushMultiplier: 1.5,
      failureRatePct: 8,
      electricityRate: 0.16,
      laborRate: 30,
      setupMinutesPerJob: 10,
      setupMinutesPerLine: 5,
      postProcessMinutesPerPart: 5,
      packagingPerJob: 2,
      shippingPerJob: 0,
      tiers: [
        { minQty: 10, discountPct: 5 },
        { minQty: 25, discountPct: 10 },
        { minQty: 50, discountPct: 15 },
        { minQty: 100, discountPct: 20 },
      ],
    },
    overhangAngle: 45,
    defaultUnit: 'mm',
    defaultMachineId: '',
    defaultMaterialId: '',
    defaultQualityId: '',
    quotePrefix: 'Q-',
    nextQuoteNumber: 1001,
    validityDays: 30,
    defaultTerms: DEFAULT_TERMS,
    theme: 'system',
    seedVersion: SEED_VERSION,
    // Set at build time when PrintQuote is served by EncloSURE, which slices with PrusaSlicer.
    slicerService: { enabled: !!import.meta.env.VITE_SLICE_API, url: (import.meta.env.VITE_SLICE_API as string | undefined) ?? '' },
  };
}

export const withId = <T>(t: T): T & { id: string } => ({ ...t, id: uid() });

export function seedProfiles() {
  return {
    machines: MACHINE_TEMPLATES.map(withId),
    materials: MATERIAL_TEMPLATES.map(withId),
    qualities: QUALITY_TEMPLATES.map(withId),
  };
}

export const TECH_LABEL: Record<Technology, string> = {
  FDM: 'FDM (filament)',
  SLA: 'Resin (SLA/MSLA)',
  SLS: 'SLS (powder)',
};
