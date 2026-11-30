import type { LengthUnit } from '../../../types';

export interface ParsedMesh {
  positions: Float32Array; // non-indexed triangles in the file's own units
  unit: LengthUnit | null; // unit declared by the file, when the format has one (3MF)
  warnings: string[];
}

export type ModelFormat = 'stl' | '3mf' | 'obj' | 'step';

export function detectFormat(fileName: string): ModelFormat | null {
  const ext = fileName.toLowerCase().split('.').pop() ?? '';
  if (ext === 'stl') return 'stl';
  if (ext === '3mf') return '3mf';
  if (ext === 'obj') return 'obj';
  if (ext === 'step' || ext === 'stp') return 'step';
  return null;
}

export const ACCEPTED_EXTENSIONS = ['.stl', '.3mf', '.obj', '.step', '.stp'];
