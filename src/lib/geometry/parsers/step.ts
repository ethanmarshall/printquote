import type { ParsedMesh } from './types';

// STEP/STP via occt-import-js (OpenCascade compiled to WASM). Loaded lazily, only when a STEP
// file is imported, because the kernel is several megabytes.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Occt = any;
let occtPromise: Promise<Occt> | null = null;

async function loadOcct(): Promise<Occt> {
  if (!occtPromise) {
    occtPromise = (async () => {
      const [{ default: factory }, { default: wasmUrl }] = await Promise.all([
        import('occt-import-js'),
        import('occt-import-js/dist/occt-import-js.wasm?url'),
      ]);
      return factory({ locateFile: () => wasmUrl });
    })();
    occtPromise.catch(() => (occtPromise = null));
  }
  return occtPromise;
}

export async function parseStep(buf: ArrayBuffer, linearDeflection = 0.05): Promise<ParsedMesh> {
  const occt = await loadOcct();
  const result = occt.ReadStepFile(new Uint8Array(buf), {
    linearUnit: 'millimeter',
    linearDeflectionType: 'bounding_box_ratio',
    linearDeflection: linearDeflection * 0.02,
    angularDeflection: 0.5,
  });
  if (!result?.success) throw new Error('Could not read STEP file (OpenCascade reported a failure).');
  const out: number[] = [];
  for (const mesh of result.meshes as { attributes: { position: { array: number[] } }; index: { array: number[] } }[]) {
    const p = mesh.attributes.position.array;
    const idx = mesh.index.array;
    for (let i = 0; i < idx.length; i++) out.push(p[idx[i] * 3], p[idx[i] * 3 + 1], p[idx[i] * 3 + 2]);
  }
  if (!out.length) throw new Error('STEP file contains no solid geometry.');
  return { positions: new Float32Array(out), unit: 'mm', warnings: result.meshes.length > 1 ? [`Merged ${result.meshes.length} bodies.`] : [] };
}
