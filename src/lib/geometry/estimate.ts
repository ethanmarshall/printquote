// Simplified slicing model. This is an ESTIMATE: it reasons about shell, infill and support
// volumes and an acceleration-limited speed model instead of generating toolpaths. Calibrate
// each machine with `timeCalibration` / `materialCalibration` against real slicer output.
import type { InfillPattern, MachineProfile, MaterialProfile, MeshAnalysis, PrintEstimate, QualityPreset } from '../../types';

export interface EstimateOverrides {
  infillPct?: number | null;
  layerHeight?: number | null;
  supports?: boolean | null;
}

/** Relative material use and print time of each infill pattern versus a plain grid. */
export const INFILL_PATTERNS: Record<InfillPattern, { label: string; material: number; time: number }> = {
  lines: { label: 'Lines', material: 1, time: 0.95 },
  grid: { label: 'Grid', material: 1, time: 1.05 },
  triangles: { label: 'Triangles', material: 1, time: 1.05 },
  cubic: { label: 'Cubic', material: 1, time: 1.08 },
  gyroid: { label: 'Gyroid', material: 1, time: 1.25 },
  honeycomb: { label: 'Honeycomb', material: 1.1, time: 1.4 },
  lightning: { label: 'Lightning', material: 0.35, time: 0.5 },
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Average speed over a move of length L that starts and ends at rest with a trapezoidal
 * velocity profile. Short moves never reach the target speed.
 */
export function effectiveSpeed(target: number, accel: number, length: number): number {
  if (target <= 0) return 0;
  if (accel <= 0 || length <= 0) return target;
  const rampDist = (target * target) / accel; // accelerate + decelerate
  const t = length >= rampDist ? length / target + target / accel : 2 * Math.sqrt(length / accel);
  return length / t;
}

export function estimatePrint(
  a: MeshAnalysis,
  machine: MachineProfile,
  material: MaterialProfile,
  quality: QualityPreset,
  overrides: EstimateOverrides = {},
  quantity = 1,
  overhangAnalysisSupports = true,
): PrintEstimate {
  const tech = machine.technology;
  const lh = clamp(overrides.layerHeight ?? quality.layerHeight, 0.01, 1.2);
  const supportsOn = (overrides.supports ?? quality.supports) && overhangAnalysisSupports;
  const height = Math.max(a.bbox.size.z, lh);
  const layers = Math.ceil(height / lh);
  const density = Math.max(0.01, material.density);
  const timeCal = machine.timeCalibration > 0 ? machine.timeCalibration : 1;
  const matCal = machine.materialCalibration > 0 ? machine.materialCalibration : 1;
  const qty = Math.max(1, Math.round(quantity));

  if (tech === 'SLA') {
    const bottom = Math.min(layers, Math.max(0, Math.round(machine.bottomLayers)));
    const buildSec = bottom * (machine.bottomExposureSec + machine.liftSec) + (layers - bottom) * (machine.layerExposureSec + machine.liftSec);
    // All parts on the plate cure together, so time per part shrinks with nesting.
    const spacing = 4;
    const footprint = (a.bbox.size.x + spacing) * (a.bbox.size.y + spacing);
    const capacity = Math.max(1, Math.floor((0.8 * machine.buildVolume.x * machine.buildVolume.y) / Math.max(1, footprint)));
    const partsPerBuild = Math.min(qty, capacity);
    const supportVol = supportsOn ? a.supportVolume * (quality.supportDensityPct / 100) : 0;
    const cm3 = ((a.volume + supportVol) / 1000) * matCal;
    const timeHours = (buildSec / 3600 / partsPerBuild) * timeCal;
    return {
      technology: tech,
      source: 'estimate',
      timeHours,
      materialGrams: cm3 * density,
      materialCm3: cm3,
      filamentMeters: 0,
      layers,
      partsPerBuild,
      idleMachineHours: 0,
      detail: { buildHours: buildSec / 3600, capacity, partCm3: a.volume / 1000, supportCm3: supportVol / 1000 },
    };
  }

  if (tech === 'SLS') {
    const bv = machine.buildVolume;
    const bboxVol = Math.max(1, a.bbox.size.x * a.bbox.size.y * a.bbox.size.z);
    const packing = clamp(machine.packingDensityPct, 1, 60) / 100;
    const capacity = Math.max(1, Math.floor((bv.x * bv.y * bv.z * packing) / bboxVol));
    const partsPerBuild = Math.min(qty, capacity);
    // Height of powder bed that must be recoated for this batch.
    const stackHeight = clamp((partsPerBuild * bboxVol) / packing / (bv.x * bv.y), height, bv.z);
    const recoatHours = ((stackHeight / lh) * machine.recoatSec) / 3600;
    const scanHours = a.volume / 1000 / Math.max(1, machine.scanRateCm3PerHour);
    const timeHours = (scanHours + recoatHours / partsPerBuild) * timeCal;
    const cm3 = (a.volume / 1000) * matCal;
    return {
      technology: tech,
      source: 'estimate',
      timeHours,
      materialGrams: cm3 * density,
      materialCm3: cm3,
      filamentMeters: 0,
      layers,
      partsPerBuild,
      idleMachineHours: machine.coolDownHours / partsPerBuild,
      detail: { buildHours: scanHours * partsPerBuild + recoatHours, capacity, stackHeight, scanHours, recoatHours },
    };
  }

  // ---- FDM ----
  const lw = clamp(quality.lineWidth || 0.42, 0.1, 2);
  const infill = clamp(overrides.infillPct ?? quality.infillPct, 0, 100) / 100;
  const pattern = INFILL_PATTERNS[quality.infillPattern] ?? INFILL_PATTERNS.grid;
  const wallT = Math.max(0, quality.perimeters) * lw;

  let wallVol = a.sideArea * wallT;
  let skinVol = a.topArea * quality.topLayers * lh + a.bottomArea * quality.bottomLayers * lh;
  const shell = wallVol + skinVol;
  if (shell > a.volume && shell > 0) {
    // Thin parts are solid: scale the shell down to the part volume.
    const f = a.volume / shell;
    wallVol *= f;
    skinVol *= f;
  }
  const coreVol = Math.max(0, a.volume - wallVol - skinVol);
  const infillVol = coreVol * infill * pattern.material;
  const supportVol = supportsOn ? a.supportVolume * (quality.supportDensityPct / 100) : 0;
  const extruded = (wallVol + skinVol + infillVol + supportVol) * matCal;

  const sf = clamp(quality.speedFactor || 1, 0.1, 3);
  const crossSection = lw * lh;
  const flowCap = machine.maxVolumetricFlow > 0 ? machine.maxVolumetricFlow / crossSection : Infinity;
  const avgEdge = a.triangleCount > 0 ? Math.sqrt(a.surfaceArea / a.triangleCount) * 1.5 : 10;
  const perimSeg = clamp(avgEdge, 1, 60);
  const infillSeg = clamp(0.5 * Math.min(a.bbox.size.x, a.bbox.size.y), 5, 150);
  const speed = (v: number, seg: number) => effectiveSpeed(Math.min(v * sf, flowCap), machine.acceleration, seg);
  const vPerim = speed(machine.perimeterSpeed, perimSeg);
  const vInfill = speed(machine.infillSpeed, infillSeg);
  const vSupport = speed(machine.supportSpeed, infillSeg);
  const t = (vol: number, v: number) => (v > 0 ? vol / crossSection / v : 0);
  const wallSec = t(wallVol, vPerim);
  const skinSec = t(skinVol, vInfill) * 1.1; // skins zig-zag with frequent turns
  const infillSec = t(infillVol, vInfill) * pattern.time;
  const supportSec = t(supportVol, vSupport);
  const extrudeSec = wallSec + skinSec + infillSec + supportSec;
  const travelSec = extrudeSec * (Math.max(0, machine.travelOverheadPct) / 100);
  const layerSec = layers * Math.max(0, machine.layerChangeSec);
  const totalSec = (extrudeSec + travelSec + layerSec) * timeCal;

  // Several parts can share one plate. FDM time still scales per part, but plate setup
  // (cleaning, first-layer check, removal) is paid once per plate.
  const fdmSpacing = 5;
  const fdmFootprint = (a.bbox.size.x + fdmSpacing) * (a.bbox.size.y + fdmSpacing);
  const fdmCapacity = Math.max(1, Math.floor((0.7 * machine.buildVolume.x * machine.buildVolume.y) / Math.max(1, fdmFootprint)));
  const filR = (machine.filamentDiameter || 1.75) / 2;
  const cm3 = extruded / 1000;
  return {
    technology: tech,
    source: 'estimate',
    timeHours: totalSec / 3600,
    materialGrams: cm3 * density,
    materialCm3: cm3,
    filamentMeters: extruded / (Math.PI * filR * filR) / 1000,
    layers,
    partsPerBuild: Math.min(qty, fdmCapacity),
    idleMachineHours: 0,
    detail: {
      wallCm3: wallVol / 1000,
      skinCm3: skinVol / 1000,
      infillCm3: infillVol / 1000,
      supportCm3: supportVol / 1000,
      wallHours: wallSec / 3600,
      skinHours: skinSec / 3600,
      infillHours: infillSec / 3600,
      supportHours: supportSec / 3600,
      travelHours: travelSec / 3600,
      layerChangeHours: layerSec / 3600,
      perimeterSpeed: vPerim,
      infillSpeed: vInfill,
    },
  };
}

export function formatHours(h: number): string {
  if (!Number.isFinite(h) || h <= 0) return '0m';
  const totalMin = Math.round(h * 60);
  const d = Math.floor(totalMin / 1440);
  const hh = Math.floor((totalMin % 1440) / 60);
  const mm = totalMin % 60;
  if (d > 0) return `${d}d ${hh}h ${mm}m`;
  if (hh > 0) return `${hh}h ${mm}m`;
  return `${mm}m`;
}
