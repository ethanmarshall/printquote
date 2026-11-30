import type { LengthUnit, MeshAnalysis, Vec3 } from '../types';
import type { ModelFormat } from '../lib/geometry/parsers/types';
import type { Quat } from '../lib/geometry/math';

export type WorkerRequest =
  | { type: 'parse'; id: number; format: ModelFormat; buffer: ArrayBuffer }
  | { type: 'analyze'; id: number; positions: Float32Array; scale: number; rotation: Quat; overhangAngle: number; rawMaxDim: number; flipNormals?: boolean }
  | { type: 'autoOrient'; id: number; positions: Float32Array; scale: number; overhangAngle: number; buildVolume: Vec3 | null }
  | { type: 'layFlat'; id: number; positions: Float32Array; scale: number };

export type WorkerResponse =
  | { type: 'progress'; id: number; fraction: number; label?: string }
  | { type: 'error'; id: number; message: string }
  | { type: 'parsed'; id: number; positions: Float32Array; unit: LengthUnit | null; warnings: string[]; rawMaxDim: number }
  | { type: 'analyzed'; id: number; analysis: MeshAnalysis; positions: Float32Array; overhang: Uint8Array }
  | { type: 'rotation'; id: number; rotation: Quat };
