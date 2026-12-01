import { useEffect, useState, type ReactNode } from 'react';
import { useApp, type ProfileKind } from '../../store/app';
import { useMoney } from '../../hooks/useQuote';
import type { InfillPattern, MachineProfile, MaterialProfile, QualityPreset, SlicerKind, Technology } from '../../types';
import { MACHINE_TEMPLATES, MATERIAL_TEMPLATES, QUALITY_TEMPLATES, TECH_LABEL, uid } from '../../lib/defaults';
import { machineHourlyRate, materialPricePerGram } from '../../lib/pricing/engine';
import { INFILL_PATTERNS } from '../../lib/geometry/estimate';
import { confirmAction, isTauri, pickExecutable } from '../../lib/platform';
import { SLICER_LABEL, sliceBackend } from '../../lib/slicer';
import { Badge, Button, Field, NumberInput, Select, TextInput, Toggle } from '../common/ui';
import { cx } from '../common/cx';

const TECHS: { value: Technology; label: string }[] = (['FDM', 'SLA', 'SLS'] as Technology[]).map((t) => ({ value: t, label: TECH_LABEL[t] }));

function Grid({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-2 gap-3 md:grid-cols-3">{children}</div>;
}
function Group({ title, children, note }: { title: string; children: ReactNode; note?: ReactNode }) {
  return (
    <fieldset className="space-y-3 rounded-lg border border-slate-200 p-4 dark:border-slate-800">
      <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{title}</legend>
      {note && <p className="text-xs text-slate-500">{note}</p>}
      {children}
    </fieldset>
  );
}
const Num = ({
  label,
  value,
  onChange,
  suffix,
  hint,
  min = 0,
  max,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  suffix?: string;
  hint?: string;
  min?: number;
  max?: number;
}) => (
  <Field label={label} hint={hint}>
    {(id) => <NumberInput id={id} value={value} min={min} max={max} suffix={suffix} onChange={onChange} />}
  </Field>
);

function ListLayout<T extends { id: string; name: string; technology: Technology }>({
  kind,
  items,
  templates,
  render,
  describe,
}: {
  kind: ProfileKind;
  items: T[];
  templates: Omit<T, 'id'>[];
  render: (item: T, set: (patch: Partial<T>) => void) => ReactNode;
  describe: (item: T) => ReactNode;
}) {
  const upsert = useApp((s) => s.upsertProfile);
  const del = useApp((s) => s.deleteProfile);
  const [selected, setSelected] = useState<string>(items[0]?.id ?? '');
  const current = items.find((i) => i.id === selected) ?? items[0];
  const set = (patch: Partial<T>) => current && void upsert(kind, { ...current, ...patch } as never);
  const add = (tplIndex: string) => {
    const tpl = templates[Number(tplIndex)];
    if (!tpl) return;
    const item = { ...tpl, id: uid(), name: `${tpl.name}` } as T;
    void upsert(kind, item as never);
    setSelected(item.id);
  };
  return (
    <div className="grid gap-4 md:grid-cols-[260px_1fr]">
      <div className="space-y-2">
        <ul className="space-y-1">
          {items.map((i) => (
            <li key={i.id}>
              <button
                type="button"
                onClick={() => setSelected(i.id)}
                className={cx(
                  'w-full rounded-md px-3 py-2 text-left text-sm transition',
                  current?.id === i.id ? 'bg-brand-600 text-white' : 'hover:bg-slate-100 dark:hover:bg-slate-800',
                )}
              >
                <span className="block truncate font-medium">{i.name}</span>
                <span className={cx('text-[11px]', current?.id === i.id ? 'text-white/80' : 'text-slate-500')}>{describe(i)}</span>
              </button>
            </li>
          ))}
        </ul>
        <Select
          aria-label="Add from template"
          value=""
          onChange={add}
          options={[{ value: '', label: '+ Add from template...' }, ...templates.map((t, i) => ({ value: String(i), label: `${t.name} (${t.technology})` }))]}
        />
      </div>
      {current ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Name" className="min-w-[200px] flex-1">
              {(id) => <TextInput id={id} value={current.name} onChange={(name) => set({ name } as Partial<T>)} />}
            </Field>
            <Field label="Technology" className="w-48">
              {(id) => <Select id={id} value={current.technology} onChange={(technology) => set({ technology } as Partial<T>)} options={TECHS} />}
            </Field>
            <Button
              icon="copy"
              onClick={() => {
                const copy = { ...current, id: uid(), name: `${current.name} copy` };
                void upsert(kind, copy as never);
                setSelected(copy.id);
              }}
            >
              Duplicate
            </Button>
            <Button variant="danger" icon="trash" onClick={async () => (await confirmAction(`Delete "${current.name}"?`)) && (await del(kind, current.id))}>
              Delete
            </Button>
          </div>
          {render(current, set)}
        </div>
      ) : (
        <p className="text-sm text-slate-500">No profiles.</p>
      )}
    </div>
  );
}

export function MachinesEditor() {
  const machines = useApp((s) => s.machines);
  const money = useMoney();
  return (
    <ListLayout<MachineProfile>
      kind="machines"
      items={machines}
      templates={MACHINE_TEMPLATES}
      describe={(m) => `${m.technology} · ${m.buildVolume.x}x${m.buildVolume.y}x${m.buildVolume.z} · ${money(machineHourlyRate(m))}/h`}
      render={(m, set) => (
        <>
          <Group title="Build volume and power">
            <Grid>
              <Num label="Width X" suffix="mm" value={m.buildVolume.x} onChange={(x) => set({ buildVolume: { ...m.buildVolume, x } })} />
              <Num label="Depth Y" suffix="mm" value={m.buildVolume.y} onChange={(y) => set({ buildVolume: { ...m.buildVolume, y } })} />
              <Num label="Height Z" suffix="mm" value={m.buildVolume.z} onChange={(z) => set({ buildVolume: { ...m.buildVolume, z } })} />
              <Num label="Average power" suffix="W" value={m.powerW} onChange={(powerW) => set({ powerW })} hint="Measured with a plug meter if you can" />
              <Num
                label="Consumables"
                suffix="/h"
                value={m.consumablesPerHour}
                onChange={(consumablesPerHour) => set({ consumablesPerHour })}
                hint="Nozzles, plates, glue, FEP, screens"
              />
            </Grid>
          </Group>
          <Group
            title="Machine rate"
            note={
              <>
                Current rate: <b>{money(machineHourlyRate(m))} per hour</b>
              </>
            }
          >
            <Toggle
              checked={m.rateMode === 'manual'}
              onChange={(on) => set({ rateMode: on ? 'manual' : 'calculated' })}
              label="Enter the hourly rate manually"
            />
            {m.rateMode === 'manual' ? (
              <Grid>
                <Num label="Hourly rate" suffix="/h" value={m.manualRate} onChange={(manualRate) => set({ manualRate })} />
              </Grid>
            ) : (
              <Grid>
                <Num label="Purchase price" value={m.purchasePrice} onChange={(purchasePrice) => set({ purchasePrice })} />
                <Num label="Lifespan" suffix="years" min={0.1} value={m.lifespanYears} onChange={(lifespanYears) => set({ lifespanYears })} />
                <Num label="Maintenance" suffix="/year" value={m.maintenancePerYear} onChange={(maintenancePerYear) => set({ maintenancePerYear })} />
                <Num
                  label="Utilization"
                  suffix="%"
                  min={0.1}
                  max={100}
                  value={m.utilizationPct}
                  onChange={(utilizationPct) => set({ utilizationPct })}
                  hint="Share of the year it is printing"
                />
              </Grid>
            )}
          </Group>
          <Group title="Estimate calibration" note="Print a few parts, compare with your slicer or real time, and set the ratio here (real / estimated).">
            <Grid>
              <Num label="Time factor" min={0.1} max={5} value={m.timeCalibration} onChange={(timeCalibration) => set({ timeCalibration })} />
              <Num label="Material factor" min={0.1} max={5} value={m.materialCalibration} onChange={(materialCalibration) => set({ materialCalibration })} />
            </Grid>
          </Group>
          {m.technology === 'FDM' && (
            <Group title="FDM motion model">
              <Grid>
                <Num label="Perimeter speed" suffix="mm/s" value={m.perimeterSpeed} onChange={(perimeterSpeed) => set({ perimeterSpeed })} />
                <Num label="Infill speed" suffix="mm/s" value={m.infillSpeed} onChange={(infillSpeed) => set({ infillSpeed })} />
                <Num label="Support speed" suffix="mm/s" value={m.supportSpeed} onChange={(supportSpeed) => set({ supportSpeed })} />
                <Num label="Travel speed" suffix="mm/s" value={m.travelSpeed} onChange={(travelSpeed) => set({ travelSpeed })} />
                <Num label="Acceleration" suffix="mm/s²" value={m.acceleration} onChange={(acceleration) => set({ acceleration })} />
                <Num label="Max flow" suffix="mm³/s" value={m.maxVolumetricFlow} onChange={(maxVolumetricFlow) => set({ maxVolumetricFlow })} />
                <Num label="Travel overhead" suffix="%" value={m.travelOverheadPct} onChange={(travelOverheadPct) => set({ travelOverheadPct })} />
                <Num label="Layer change" suffix="s" value={m.layerChangeSec} onChange={(layerChangeSec) => set({ layerChangeSec })} />
                <Num label="Filament diameter" suffix="mm" value={m.filamentDiameter} onChange={(filamentDiameter) => set({ filamentDiameter })} />
              </Grid>
            </Group>
          )}
          {m.technology === 'SLA' && (
            <Group title="Resin exposure">
              <Grid>
                <Num label="Layer exposure" suffix="s" value={m.layerExposureSec} onChange={(layerExposureSec) => set({ layerExposureSec })} />
                <Num label="Bottom layers" value={m.bottomLayers} onChange={(bottomLayers) => set({ bottomLayers })} />
                <Num label="Bottom exposure" suffix="s" value={m.bottomExposureSec} onChange={(bottomExposureSec) => set({ bottomExposureSec })} />
                <Num label="Lift and retract" suffix="s" value={m.liftSec} onChange={(liftSec) => set({ liftSec })} />
                <Num
                  label="Wash and cure cost"
                  hint="Per build: IPA, gloves, cure station"
                  value={m.washCureCost}
                  onChange={(washCureCost) => set({ washCureCost })}
                />
                <Num
                  label="Wash and cure time"
                  suffix="min"
                  value={m.washCureMinutes}
                  onChange={(washCureMinutes) => set({ washCureMinutes })}
                  hint="Lead time only"
                />
              </Grid>
            </Group>
          )}
          {m.technology === 'SLS' && (
            <Group title="Powder bed">
              <Grid>
                <Num label="Recoat time" suffix="s/layer" value={m.recoatSec} onChange={(recoatSec) => set({ recoatSec })} />
                <Num label="Sinter rate" suffix="cm³/h" value={m.scanRateCm3PerHour} onChange={(scanRateCm3PerHour) => set({ scanRateCm3PerHour })} />
                <Num label="Packing density" suffix="%" value={m.packingDensityPct} onChange={(packingDensityPct) => set({ packingDensityPct })} />
                <Num label="Cool-down" suffix="h" value={m.coolDownHours} onChange={(coolDownHours) => set({ coolDownHours })} />
              </Grid>
            </Group>
          )}
          {m.technology === 'FDM' && <SlicerGroup m={m} set={set} />}
        </>
      )}
    />
  );
}

const PATH_HINT: Record<Exclude<SlicerKind, 'none'>, string> = {
  prusaslicer: '/Applications/PrusaSlicer.app/Contents/MacOS/PrusaSlicer  or  C:\\Program Files\\Prusa3D\\PrusaSlicer\\prusa-slicer-console.exe',
  orcaslicer: '/Applications/OrcaSlicer.app/Contents/MacOS/OrcaSlicer  or  C:\\Program Files\\OrcaSlicer\\orca-slicer.exe',
  bambustudio: '/Applications/BambuStudio.app/Contents/MacOS/BambuStudio  or  C:\\Program Files\\Bambu Studio\\bambu-studio.exe',
};

function SlicerGroup({ m, set }: { m: MachineProfile; set: (patch: Partial<MachineProfile>) => void }) {
  const service = useApp((s) => s.settings.slicerService);
  const serverInfo = useApp((s) => s.serverInfo);
  const loadServerInfo = useApp((s) => s.loadServerInfo);
  const desktop = isTauri();
  const backend = sliceBackend(m, { slicerService: service }, desktop);
  useEffect(() => {
    if (service.enabled && service.url) loadServerInfo().catch(() => undefined);
  }, [service.enabled, service.url, loadServerInfo]);
  const printers = serverInfo?.info?.printers ?? [];
  return (
    <Group
      title="Slicer"
      note={
        backend === 'desktop'
          ? `Every part on this machine is sliced with ${SLICER_LABEL[m.slicerKind]} on this computer. The estimate shows until it finishes.`
          : backend === 'server'
            ? 'Every part on this machine is sliced on the slicing server (PrusaSlicer). The estimate shows until it finishes.'
            : 'Parts use the estimate. Set up a slicing server (Settings, Integrations) or, in the desktop app, a slicer on this computer.'
      }
    >
      <Toggle checked={m.slicerAuto !== false} onChange={(slicerAuto) => set({ slicerAuto })} label="Slice every part automatically" />
      {service.enabled && (
        <Grid>
          <Field label="Server printer profile" hint="Speeds and bed the server slices with">
            {(id) => (
              <Select
                id={id}
                value={printers.some((p) => p.id === m.serverPrinter) ? (m.serverPrinter ?? '') : ''}
                onChange={(serverPrinter) => set({ serverPrinter })}
                options={[
                  { value: '', label: `Generic (${m.buildVolume.x} x ${m.buildVolume.y} bed)` },
                  ...printers.map((p) => ({ value: p.id, label: p.name })),
                ]}
              />
            )}
          </Field>
        </Grid>
      )}
      {desktop && (
        <>
          <Grid>
            <Field label="Slicer on this computer">
              {(id) => (
                <Select
                  id={id}
                  value={m.slicerKind}
                  onChange={(slicerKind) => set({ slicerKind })}
                  options={(Object.keys(SLICER_LABEL) as SlicerKind[]).map((k) => ({ value: k, label: SLICER_LABEL[k] }))}
                />
              )}
            </Field>
          </Grid>
          {m.slicerKind !== 'none' && (
            <div className="grid gap-3 md:grid-cols-2">
              <Field label="Program">
                {(id) => (
                  <div className="flex gap-2">
                    <TextInput
                      id={id}
                      value={m.slicerPath}
                      onChange={(slicerPath) => set({ slicerPath })}
                      placeholder={PATH_HINT[m.slicerKind as Exclude<SlicerKind, 'none'>]}
                    />
                    <Button
                      onClick={async () => {
                        const p = await pickExecutable();
                        if (p) set({ slicerPath: p });
                      }}
                    >
                      Browse
                    </Button>
                  </div>
                )}
              </Field>
              <Field
                label={m.slicerKind === 'prusaslicer' ? 'Config file (.ini)' : 'Preset files'}
                hint={
                  m.slicerKind === 'prusaslicer'
                    ? 'From PrusaSlicer: File, Export, Export Config. Leave empty for its defaults.'
                    : 'Full (not "inherits") preset files, semicolon-separated: machine.json;process.json;filament.json'
                }
              >
                {(id) => <TextInput id={id} value={m.slicerConfigPath} onChange={(slicerConfigPath) => set({ slicerConfigPath })} />}
              </Field>
            </div>
          )}
        </>
      )}
    </Group>
  );
}

export function MaterialsEditor() {
  const materials = useApp((s) => s.materials);
  const money = useMoney();
  return (
    <ListLayout<MaterialProfile>
      kind="materials"
      items={materials}
      templates={MATERIAL_TEMPLATES}
      describe={(m) => `${m.technology} · ${money(materialPricePerGram(m) * 1000)}/kg`}
      render={(m, set) => (
        <Group
          title="Cost and properties"
          note={
            <>
              Effective price: <b>{money(materialPricePerGram(m) * 1000)} per kg</b>, {money(materialPricePerGram(m))} per gram.
            </>
          }
        >
          <Grid>
            <Field label="Priced per">
              {(id) => (
                <Select
                  id={id}
                  value={m.priceUnit}
                  onChange={(priceUnit) => set({ priceUnit })}
                  options={[
                    { value: 'kg', label: 'Kilogram' },
                    { value: 'spool', label: 'Spool / bottle' },
                    { value: 'liter', label: 'Liter' },
                  ]}
                />
              )}
            </Field>
            <Num label="Price" value={m.price} onChange={(price) => set({ price })} />
            {m.priceUnit === 'spool' && (
              <Num label="Spool net weight" suffix="g" min={1} value={m.spoolWeightG} onChange={(spoolWeightG) => set({ spoolWeightG })} />
            )}
            <Num label="Density" suffix="g/cm³" min={0.1} value={m.density} onChange={(density) => set({ density })} />
            <Num
              label="Waste factor"
              suffix="%"
              value={m.wastePct}
              onChange={(wastePct) => set({ wastePct })}
              hint={m.technology === 'SLS' ? 'Include powder refresh' : 'Purge, priming, failed starts'}
            />
            <Field label="Color">
              {(id) => (
                <input
                  id={id}
                  type="color"
                  className="h-9 w-full rounded-md border border-slate-300 dark:border-slate-700"
                  value={m.color}
                  onChange={(e) => set({ color: e.target.value })}
                />
              )}
            </Field>
          </Grid>
        </Group>
      )}
    />
  );
}

export function QualitiesEditor() {
  const qualities = useApp((s) => s.qualities);
  return (
    <ListLayout<QualityPreset>
      kind="qualities"
      items={qualities}
      templates={QUALITY_TEMPLATES}
      describe={(q) => `${q.technology} · ${q.layerHeight} mm${q.technology === 'FDM' ? ` · ${q.infillPct}%` : ''}`}
      render={(q, set) => (
        <Group title="Settings">
          <Grid>
            <Num label="Layer height" suffix="mm" min={0.01} value={q.layerHeight} onChange={(layerHeight) => set({ layerHeight })} />
            {q.technology === 'FDM' && (
              <>
                <Num label="Line width" suffix="mm" min={0.1} value={q.lineWidth} onChange={(lineWidth) => set({ lineWidth })} />
                <Num label="Perimeters" value={q.perimeters} onChange={(perimeters) => set({ perimeters: Math.round(perimeters) })} />
                <Num label="Top layers" value={q.topLayers} onChange={(topLayers) => set({ topLayers: Math.round(topLayers) })} />
                <Num label="Bottom layers" value={q.bottomLayers} onChange={(bottomLayers) => set({ bottomLayers: Math.round(bottomLayers) })} />
                <Num label="Infill" suffix="%" max={100} value={q.infillPct} onChange={(infillPct) => set({ infillPct })} />
                <Field label="Infill pattern">
                  {(id) => (
                    <Select<InfillPattern>
                      id={id}
                      value={q.infillPattern}
                      onChange={(infillPattern) => set({ infillPattern })}
                      options={(Object.keys(INFILL_PATTERNS) as InfillPattern[]).map((p) => ({
                        value: p,
                        label: `${INFILL_PATTERNS[p].label} (time x${INFILL_PATTERNS[p].time})`,
                      }))}
                    />
                  )}
                </Field>
                <Num label="Speed factor" min={0.1} max={3} value={q.speedFactor} onChange={(speedFactor) => set({ speedFactor })} hint="1 = machine speeds" />
              </>
            )}
            {q.technology !== 'SLS' && (
              <Num label="Support density" suffix="%" max={100} value={q.supportDensityPct} onChange={(supportDensityPct) => set({ supportDensityPct })} />
            )}
          </Grid>
          {q.technology !== 'SLS' ? (
            <Toggle checked={q.supports} onChange={(supports) => set({ supports })} label="Generate supports by default" />
          ) : (
            <Badge>SLS needs no supports</Badge>
          )}
        </Group>
      )}
    />
  );
}
