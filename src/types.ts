// Shared domain types. Everything here is plain data so it can be stored in IndexedDB,
// posted to workers, and exported to JSON backups without transformation.

export type Technology = 'FDM' | 'SLA' | 'SLS';
export type LengthUnit = 'mm' | 'cm' | 'in';
export type PricingMode = 'markup' | 'margin';
export type SlicerKind = 'none' | 'prusaslicer' | 'orcaslicer' | 'bambustudio';
export type InfillPattern = 'lines' | 'grid' | 'triangles' | 'cubic' | 'gyroid' | 'honeycomb' | 'lightning';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface MachineProfile {
  id: string;
  name: string;
  technology: Technology;
  buildVolume: Vec3; // mm
  powerW: number; // average draw while printing
  rateMode: 'calculated' | 'manual';
  purchasePrice: number;
  lifespanYears: number;
  maintenancePerYear: number;
  utilizationPct: number; // share of the year the machine is printing
  manualRate: number; // per hour, used when rateMode = 'manual'
  consumablesPerHour: number; // nozzle wear, build plate, glue, FEP, etc.
  // Time model calibration: multiply estimated time by this (measure on real prints).
  timeCalibration: number;
  materialCalibration: number;
  // FDM motion model
  filamentDiameter: number;
  perimeterSpeed: number; // mm/s
  infillSpeed: number;
  supportSpeed: number;
  travelSpeed: number;
  acceleration: number; // mm/s^2
  maxVolumetricFlow: number; // mm^3/s hotend limit
  travelOverheadPct: number;
  layerChangeSec: number;
  // Resin model
  layerExposureSec: number;
  bottomLayers: number;
  bottomExposureSec: number;
  liftSec: number;
  washCureMinutes: number;
  washCureCost: number; // IPA, gloves, cure station wear per job
  // SLS model
  recoatSec: number;
  scanRateCm3PerHour: number;
  packingDensityPct: number;
  coolDownHours: number;
  // Desktop: optional slicer CLI for exact numbers
  slicerKind: SlicerKind;
  slicerAuto?: boolean; // slice every part automatically (default true when a slicer is available)
  serverPrinter?: string; // printer profile id on the slicing server ('' = generic, using this build volume)
  slicerPath: string;
  slicerConfigPath: string;
}

export interface MaterialProfile {
  id: string;
  name: string;
  technology: Technology;
  priceUnit: 'kg' | 'spool' | 'liter';
  price: number;
  spoolWeightG: number; // when priceUnit = 'spool'
  density: number; // g/cm^3
  wastePct: number; // purge, priming, supports removed, failed-first-layer, powder refresh (SLS)
  color: string;
}

export interface QualityPreset {
  id: string;
  name: string;
  technology: Technology;
  layerHeight: number; // mm
  lineWidth: number; // mm (FDM)
  perimeters: number;
  topLayers: number;
  bottomLayers: number;
  infillPct: number;
  infillPattern: InfillPattern;
  speedFactor: number; // 1 = machine speeds, 0.7 = slow/fine
  supports: boolean;
  supportDensityPct: number;
}

export interface QuantityTier {
  minQty: number;
  discountPct: number;
}

export interface CompanyInfo {
  name: string;
  address: string;
  email: string;
  phone: string;
  website: string;
  taxId: string;
  logoDataUrl: string;
  brandColor: string;
}

export interface PricingSettings {
  currency: string; // ISO 4217
  locale: string;
  mode: PricingMode;
  markupPct: number;
  marginPct: number;
  taxPct: number;
  taxLabel: string;
  taxShipping: boolean;
  minOrderCharge: number;
  rushMultiplier: number;
  failureRatePct: number;
  electricityRate: number; // per kWh
  laborRate: number; // per hour
  setupMinutesPerJob: number; // quote prep, file checks, slicing
  setupMinutesPerLine: number; // per distinct part: plate prep, first-layer check
  postProcessMinutesPerPart: number; // default for new lines
  packagingPerJob: number;
  shippingPerJob: number;
  tiers: QuantityTier[];
}

export interface AppSettings {
  id: 'app';
  onboarded: boolean;
  company: CompanyInfo;
  pricing: PricingSettings;
  overhangAngle: number; // degrees from vertical; steeper faces need support
  defaultUnit: LengthUnit;
  defaultMachineId: string;
  defaultMaterialId: string;
  defaultQualityId: string;
  quotePrefix: string;
  nextQuoteNumber: number;
  validityDays: number;
  defaultTerms: string;
  theme: 'system' | 'light' | 'dark';
  seedVersion: number;
  slicerService: { enabled: boolean; url: string }; // optional slicing server (EncloSURE's /api/slice) // which built-in profile set this install has received (see SEED_VERSION)
}

/** Geometry measurements derived from a mesh in its current orientation, in mm. */
export interface MeshAnalysis {
  triangleCount: number;
  volume: number; // mm^3 (absolute)
  signedVolume: number;
  surfaceArea: number; // mm^2
  sideArea: number; // near-vertical wall area (gets perimeters)
  topArea: number; // upward-facing near-horizontal area
  bottomArea: number; // downward-facing near-horizontal area
  bedContactArea: number;
  overhangArea: number;
  supportVolume: number; // estimated support envelope, mm^3 (before density)
  bbox: { min: Vec3; max: Vec3; size: Vec3 };
  centerOfMass: Vec3;
  validation: MeshValidation;
}

export interface MeshValidation {
  watertight: boolean;
  boundaryEdges: number;
  nonManifoldEdges: number;
  inconsistentEdges: number;
  degenerateTriangles: number;
  invertedNormals: boolean;
  zeroVolume: boolean;
  scaleWarning: 'tiny' | 'huge' | null;
  suggestedUnit: LengthUnit | null;
  issues: string[];
}

export interface PrintEstimate {
  technology: Technology;
  source: 'estimate' | 'slicer';
  timeHours: number;
  materialGrams: number; // part + supports, before waste
  materialCm3: number;
  filamentMeters: number;
  layers: number;
  partsPerBuild: number; // parts that share one plate/bed; resin and SLS also share the print time
  idleMachineHours: number; // per part: machine occupied but not drawing print power (SLS cool-down)
  detail: Record<string, number>;
}

export interface StoredModel {
  id: string;
  name: string;
  fileName: string;
  format: 'stl' | '3mf' | 'obj' | 'step';
  sourceUnit: LengthUnit; // unit the file's raw numbers are in
  detectedUnit: LengthUnit | null; // unit declared by the file (3MF/STEP)
  rawMaxDim: number; // largest bbox dimension in source units
  warnings: string[];
  positions: Float32Array; // raw, in source units, non-indexed triangles
  rotation: [number, number, number, number]; // quaternion x,y,z,w
  thumbnail: string; // data URL
  createdAt: number;
}

export interface QuoteLine {
  id: string;
  modelId: string;
  name: string;
  quantity: number;
  machineId: string;
  materialId: string;
  qualityId: string;
  infillPct: number | null; // overrides the quality preset when set
  layerHeight: number | null;
  supports: boolean | null;
  postProcessMinutes: number;
  extraCost: number; // inserts, hardware, paint, per part
  notes: string;
  analysis: MeshAnalysis | null;
  slicer: {
    timeHours: number;
    materialGrams: number;
    filamentMm?: number; // filament length; grams are recomputed from it for the chosen material
    key?: string; // inputs the result was produced from (see lib/slicer)
    backend?: 'desktop' | 'server';
    profileOnly?: boolean; // slicer rejected the per-line overrides; numbers use its profile settings
  } | null;
}

export interface Customer {
  name: string;
  company: string;
  email: string;
  phone: string;
  address: string;
}

export interface Quote {
  id: string;
  number: string;
  status: 'draft' | 'sent' | 'accepted' | 'declined';
  createdAt: number;
  updatedAt: number;
  validUntil: string; // yyyy-mm-dd
  customer: Customer;
  lines: QuoteLine[];
  rush: boolean;
  shipping: number | null; // overrides settings when set
  notes: string;
  terms: string;
  totalSnapshot: number;
  currency: string;
}
