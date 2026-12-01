import { useApp } from '../../store/app';
import { useMoney, useProfiles } from '../../hooks/useQuote';
import type { LineResult } from '../../lib/pricing/quote';
import type { LengthUnit } from '../../types';
import { formatHours } from '../../lib/geometry/estimate';
import { isTauri } from '../../lib/platform';
import { SLICER_LABEL, sliceBackend } from '../../lib/slicer';
import { TECH_LABEL } from '../../lib/defaults';
import { Badge, Button, Field, NumberInput, Select, Stat, TextArea, TextInput } from '../common/ui';
import { Icon } from '../common/Icon';

const UNIT_LABEL: Record<LengthUnit, string> = { mm: 'Millimetres', cm: 'Centimetres', in: 'Inches' };

export function LineEditor({ lr }: { lr: LineResult }) {
  const l = lr.line;
  const update = useApp((s) => s.updateLine);
  const model = useApp((s) => s.models[l.modelId]);
  const rt = useApp((s) => s.runtime[l.modelId]);
  const setUnit = useApp((s) => s.setModelUnit);
  const fixNormals = useApp((s) => s.fixNormals);
  const slice = useApp((s) => s.sliceLine);
  const sliceSt = useApp((s) => s.slicing[l.id]);
  const service = useApp((s) => s.settings.slicerService);
  const backend = sliceBackend(lr.machine, { slicerService: service }, isTauri());
  const slicerName = backend === 'server' ? 'PrusaSlicer on the server' : lr.machine ? SLICER_LABEL[lr.machine.slicerKind] : 'the slicer';
  const { machines, materials, qualities } = useProfiles();
  const money = useMoney();
  const tech = lr.machine?.technology ?? 'FDM';
  const a = l.analysis;
  const e = lr.estimate;
  const v = a?.validation;
  const set = (patch: Partial<typeof l>) => update(l.id, patch);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-[1fr_90px] gap-3">
        <Field label="Part name">{(id) => <TextInput id={id} value={l.name} onChange={(name) => set({ name })} />}</Field>
        <Field label="Quantity">{(id) => <NumberInput id={id} value={l.quantity} min={1} step={1} onChange={(quantity) => set({ quantity })} />}</Field>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <Field label="Machine" className="col-span-2">
          {(id) => (
            <Select
              id={id}
              value={l.machineId}
              onChange={(machineId) => set({ machineId })}
              options={machines.map((m) => ({ value: m.id, label: `${m.name} (${m.technology})` }))}
            />
          )}
        </Field>
        <Field label="Material">
          {(id) => (
            <Select
              id={id}
              value={l.materialId}
              onChange={(materialId) => set({ materialId })}
              options={materials.filter((m) => m.technology === tech).map((m) => ({ value: m.id, label: m.name }))}
            />
          )}
        </Field>
        <Field label="Quality">
          {(id) => (
            <Select
              id={id}
              value={l.qualityId}
              onChange={(qualityId) => set({ qualityId, layerHeight: null, infillPct: null })}
              options={qualities.filter((q) => q.technology === tech).map((q) => ({ value: q.id, label: `${q.name} (${q.layerHeight} mm)` }))}
            />
          )}
        </Field>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <Field label="Layer height" hint={l.layerHeight === null ? 'From preset' : undefined}>
          {(id) => (
            <NumberInput
              id={id}
              value={l.layerHeight ?? lr.quality?.layerHeight}
              min={0.01}
              max={1.2}
              suffix="mm"
              onChange={(layerHeight) => set({ layerHeight })}
            />
          )}
        </Field>
        {tech === 'FDM' && (
          <Field label="Infill" hint={l.infillPct === null ? 'From preset' : undefined}>
            {(id) => (
              <NumberInput id={id} value={l.infillPct ?? lr.quality?.infillPct} min={0} max={100} suffix="%" onChange={(infillPct) => set({ infillPct })} />
            )}
          </Field>
        )}
        {tech !== 'SLS' && (
          <Field label="Supports">
            {(id) => (
              <Select
                id={id}
                value={l.supports === null ? 'preset' : l.supports ? 'on' : 'off'}
                onChange={(val) => set({ supports: val === 'preset' ? null : val === 'on' })}
                options={[
                  { value: 'preset', label: `Preset (${lr.quality?.supports ? 'on' : 'off'})` },
                  { value: 'on', label: 'On' },
                  { value: 'off', label: 'Off' },
                ]}
              />
            )}
          </Field>
        )}
        <Field label="Post-processing" hint="Minutes per part">
          {(id) => <NumberInput id={id} value={l.postProcessMinutes} min={0} suffix="min" onChange={(postProcessMinutes) => set({ postProcessMinutes })} />}
        </Field>
        <Field label="Extras per part" hint="Inserts, hardware, paint">
          {(id) => <NumberInput id={id} value={l.extraCost} min={0} onChange={(extraCost) => set({ extraCost })} />}
        </Field>
      </div>

      <Field label="Line notes (shown on the quote)">{(id) => <TextArea id={id} rows={2} value={l.notes} onChange={(notes) => set({ notes })} />}</Field>

      {lr.warnings.length > 0 && (
        <div className="space-y-1 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          {lr.warnings.map((w) => (
            <p key={w} className="flex gap-1.5">
              <Icon name="alert" className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {w}
            </p>
          ))}
        </div>
      )}

      <div>
        <div className="mb-2 flex items-center justify-between">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Estimate per part</h4>
          {e && (e.source === 'slicer' ? <Badge tone="blue">From slicer</Badge> : <Badge tone="amber">Estimate</Badge>)}
        </div>
        {e && a ? (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <Stat
              label="Print time"
              value={formatHours(e.timeHours)}
              sub={e.partsPerBuild > 1 && tech !== 'FDM' ? `shared by ${e.partsPerBuild} per build` : undefined}
            />
            <Stat
              label="Material"
              value={`${e.materialGrams.toFixed(1)} g`}
              sub={tech === 'FDM' ? `${e.filamentMeters.toFixed(2)} m filament` : `${e.materialCm3.toFixed(1)} cm³`}
            />
            <Stat label="Layers" value={e.layers.toLocaleString()} />
            <Stat label="Part volume" value={`${(a.volume / 1000).toFixed(2)} cm³`} />
            <Stat label="Surface area" value={`${(a.surfaceArea / 100).toFixed(1)} cm²`} />
            <Stat label="Size (mm)" value={`${a.bbox.size.x.toFixed(1)} x ${a.bbox.size.y.toFixed(1)} x ${a.bbox.size.z.toFixed(1)}`} />
            <Stat label="Overhang area" value={`${(a.overhangArea / 100).toFixed(1)} cm²`} />
            <Stat
              label="Support envelope"
              value={`${(a.supportVolume / 1000).toFixed(1)} cm³`}
              sub={lr.quality && tech !== 'SLS' ? `${lr.quality.supportDensityPct}% density` : undefined}
            />
            <Stat
              label="Unit price"
              value={lr.cost ? money(lr.cost.unitPrice) : '-'}
              sub={lr.cost && lr.cost.discountPct > 0 ? `${lr.cost.discountPct}% qty discount` : undefined}
            />
          </div>
        ) : (
          <p className="text-sm text-slate-500">{rt?.status === 'error' ? rt.error : 'Analyzing model...'}</p>
        )}
        {backend && a && (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
            {sliceSt?.status === 'queued' || sliceSt?.status === 'running' ? (
              <span className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300" aria-live="polite">
                <Icon name="refresh" className="h-3.5 w-3.5 animate-spin" />
                {sliceSt.status === 'queued' ? 'Waiting for the slicer...' : `Slicing with ${slicerName}...`}
              </span>
            ) : sliceSt?.status === 'error' ? (
              <span className="text-amber-700 dark:text-amber-300" title={sliceSt.error}>
                Slicer failed, showing the estimate: {sliceSt.error?.slice(0, 140)}
              </span>
            ) : l.slicer ? (
              <span className="text-slate-600 dark:text-slate-300">
                Time and filament from {l.slicer.backend === 'server' ? 'PrusaSlicer on the server' : slicerName}
                {l.slicer.profileOnly ? " (its profile settings: it did not accept this line's layer height, infill or supports)" : ''}.
              </span>
            ) : null}
            <Button size="sm" variant="ghost" icon="refresh" onClick={() => slice(l.id, { manual: true })} disabled={sliceSt?.status === 'running'}>
              Re-slice
            </Button>
          </div>
        )}
        <p className="mt-2 text-[11px] text-slate-500">
          {e?.source === 'slicer'
            ? 'Print time and filament come from a real slicer run; the other figures come from the mesh analysis.'
            : "Print time and material are estimated with a simplified slicing model. Tune each machine's calibration factors against your slicer for best results."}
        </p>
      </div>

      {model && (
        <div className="space-y-3 rounded-lg border border-slate-200 p-3 dark:border-slate-800">
          <div className="flex items-center justify-between gap-2">
            <h4 className="truncate text-xs font-semibold uppercase tracking-wide text-slate-500" title={model.fileName}>
              Model: {model.fileName}
            </h4>
            <Badge>{model.format.toUpperCase()}</Badge>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="File units" hint={model.detectedUnit ? `Declared by file: ${model.detectedUnit}` : 'STL/OBJ have no units'}>
              {(id) => (
                <Select
                  id={id}
                  value={model.sourceUnit}
                  onChange={(u) => setUnit(model.id, u)}
                  options={(['mm', 'cm', 'in'] as LengthUnit[]).map((u) => ({ value: u, label: UNIT_LABEL[u] }))}
                />
              )}
            </Field>
            <Stat label="Triangles" value={a ? a.triangleCount.toLocaleString() : '-'} sub={TECH_LABEL[tech]} />
          </div>
          {v?.suggestedUnit && v.suggestedUnit !== model.sourceUnit && !model.detectedUnit && (
            <div className="flex items-center justify-between gap-2 rounded-md bg-sky-50 p-2 text-xs text-sky-900 dark:bg-sky-950/50 dark:text-sky-200">
              <span>
                This part is very small in {model.sourceUnit}. It may be in {UNIT_LABEL[v.suggestedUnit].toLowerCase()}.
              </span>
              <Button size="sm" onClick={() => setUnit(model.id, v.suggestedUnit!)}>
                Use {v.suggestedUnit}
              </Button>
            </div>
          )}
          {v && v.issues.length === 0 && (
            <p className="flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-400">
              <Icon name="check" className="h-3.5 w-3.5" /> Mesh is watertight and manifold.
            </p>
          )}
          {v && v.issues.length > 0 && (
            <ul className="space-y-1 text-xs text-amber-800 dark:text-amber-300">
              {v.issues.map((i) => (
                <li key={i} className="flex gap-1.5">
                  <Icon name="alert" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  {i}
                </li>
              ))}
            </ul>
          )}
          {v?.invertedNormals && (
            <Button size="sm" icon="refresh" onClick={() => fixNormals(model.id)}>
              Fix normals (flip winding)
            </Button>
          )}
          {model.warnings.length > 0 && <p className="text-[11px] text-slate-500">{model.warnings.join(' ')}</p>}
        </div>
      )}
    </div>
  );
}
