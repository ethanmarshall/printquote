/// <reference lib="webworker" />
// Heavy geometry runs here so the UI never blocks: parsing (including the STEP kernel),
// measurement, validation, support estimation and orientation search.
import { analyzeMesh, autoOrientRotation, layFlatRotation, overhangMask } from '../lib/geometry/analysis';
import { computeBounds, flipWinding, IDENTITY, placeOnBed, transformPositions } from '../lib/geometry/math';
import { parseModel } from '../lib/geometry/parsers';
import type { WorkerRequest, WorkerResponse } from './protocol';

const ctx = self as unknown as DedicatedWorkerGlobalScope;
const post = (msg: WorkerResponse, transfer: Transferable[] = []) => ctx.postMessage(msg, transfer);

ctx.onmessage = async (ev: MessageEvent<WorkerRequest>) => {
  const req = ev.data;
  const progress = (fraction: number, label?: string) => post({ type: 'progress', id: req.id, fraction, label });
  try {
    switch (req.type) {
      case 'parse': {
        progress(0.1, req.format === 'step' ? 'Loading STEP kernel' : 'Parsing');
        const parsed = await parseModel(req.format, req.buffer);
        const b = computeBounds(parsed.positions);
        post(
          {
            type: 'parsed',
            id: req.id,
            positions: parsed.positions,
            unit: parsed.unit,
            warnings: parsed.warnings,
            rawMaxDim: Math.max(b.size.x, b.size.y, b.size.z),
          },
          [parsed.positions.buffer],
        );
        break;
      }
      case 'analyze': {
        progress(0.02, 'Orienting');
        const pos = placeOnBed(transformPositions(req.positions, req.rotation, req.scale));
        if (req.flipNormals) flipWinding(pos);
        const analysis = analyzeMesh(pos, req.overhangAngle, req.rawMaxDim, progress);
        const overhang = overhangMask(pos, req.overhangAngle);
        post({ type: 'analyzed', id: req.id, analysis, positions: pos, overhang }, [pos.buffer, overhang.buffer]);
        break;
      }
      case 'autoOrient': {
        const pos = transformPositions(req.positions, IDENTITY, req.scale);
        const r = autoOrientRotation(pos, req.overhangAngle, req.buildVolume, progress);
        post({ type: 'rotation', id: req.id, rotation: r.rotation });
        break;
      }
      case 'layFlat': {
        const pos = transformPositions(req.positions, IDENTITY, req.scale);
        post({ type: 'rotation', id: req.id, rotation: layFlatRotation(pos) });
        break;
      }
    }
  } catch (e) {
    post({ type: 'error', id: req.id, message: e instanceof Error ? e.message : String(e) });
  }
};
