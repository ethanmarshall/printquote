// Small platform layer: the same UI runs in a browser tab, as an installed PWA, and inside
// the Tauri desktop shell. Only file saving and the slicer bridge differ.
import type { SlicerKind } from '../../types';

export const isTauri = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Save a file: native save dialog on desktop (webviews ignore <a download>), download in browsers. */
export async function saveFile(blob: Blob, fileName: string): Promise<boolean> {
  if (!isTauri()) {
    downloadBlob(blob, fileName);
    return true;
  }
  const { invoke } = await import('@tauri-apps/api/core');
  const bytes = new Uint8Array(await blob.arrayBuffer());
  // The Rust side shows the dialog and writes the file, so web content never picks paths.
  return invoke<boolean>('save_file', bytes, { headers: { 'x-file-name': encodeURIComponent(fileName) } });
}

export interface SlicerResult {
  timeHours: number;
  materialGrams: number;
  filamentMm: number;
}

/**
 * Desktop only: run a slicer command line (PrusaSlicer, OrcaSlicer or Bambu Studio) on an STL and
 * read time and filament from what it writes. `args` are extra options such as layer height.
 */
export async function runSlicer(
  kind: Exclude<SlicerKind, 'none'>,
  slicerPath: string,
  configPath: string,
  stl: Uint8Array,
  args: string[] = [],
): Promise<SlicerResult> {
  if (!isTauri()) throw new Error('The slicer command line is only available in the desktop app.');
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<SlicerResult>('slicer_estimate', stl, {
    headers: {
      'x-slicer-kind': kind,
      'x-slicer-path': encodeURIComponent(slicerPath),
      'x-config-path': encodeURIComponent(configPath),
      'x-slicer-args': encodeURIComponent(args.join('\n')),
    },
  });
}

export async function pickExecutable(): Promise<string | null> {
  if (!isTauri()) return null;
  const { open } = await import('@tauri-apps/plugin-dialog');
  const p = await open({ multiple: false, directory: false });
  return typeof p === 'string' ? p : null;
}

/** Yes/no confirmation. Uses the native dialog on desktop, where webviews may ignore window.confirm. */
export async function confirmAction(message: string): Promise<boolean> {
  if (!isTauri()) return window.confirm(message);
  const { confirm } = await import('@tauri-apps/plugin-dialog');
  return confirm(message, { title: 'PrintQuote', kind: 'warning' });
}

export function readFileAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}
