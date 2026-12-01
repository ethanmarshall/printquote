import { useState } from 'react';
import { useApp } from '../../store/app';
import { useProfiles } from '../../hooks/useQuote';
import type { MachineProfile, MaterialProfile } from '../../types';
import { TECH_LABEL } from '../../lib/defaults';
import { machineHourlyRate, materialPricePerGram, formatMoney } from '../../lib/pricing/engine';
import { Button, Field, Modal, NumberInput, Select, TextInput } from '../common/ui';
import { cx } from '../common/cx';
import { CURRENCIES } from '../../lib/currencies';
import { PricingForm } from '../settings/forms';

const STEPS = ['Business', 'Machine', 'Material', 'Rates', 'Done'];

export function SetupWizard() {
  const settings = useApp((s) => s.settings);
  const update = useApp((s) => s.updateSettings);
  const upsert = useApp((s) => s.upsertProfile);
  const { machines, materials, qualities } = useProfiles();
  const [step, setStep] = useState(0);
  const [company, setCompany] = useState(settings.company);
  const [pricing, setPricing] = useState(settings.pricing);
  const initialMachine = machines.find((m) => m.id === settings.defaultMachineId) ?? machines[0];
  const [machine, setMachine] = useState<MachineProfile>(initialMachine);
  const [material, setMaterial] = useState<MaterialProfile>(
    materials.find((m) => m.id === settings.defaultMaterialId && m.technology === initialMachine?.technology) ??
      materials.find((m) => m.technology === initialMachine?.technology) ??
      materials[0],
  );
  const money = (v: number) => formatMoney(v, pricing.currency, pricing.locale);
  const compatible = materials.filter((m) => m.technology === machine?.technology);

  const finish = async () => {
    await upsert('machines', machine);
    await upsert('materials', material);
    const q = qualities.find((x) => x.technology === machine.technology && x.name === 'Standard') ?? qualities.find((x) => x.technology === machine.technology);
    await update({ company, pricing, onboarded: true, defaultMachineId: machine.id, defaultMaterialId: material.id, defaultQualityId: q?.id ?? '' });
  };
  const skip = () => void update({ onboarded: true });
  if (!machine || !material) return null;

  return (
    <Modal open onClose={skip} title="Set up PrintQuote" wide dismissable>
      <ol className="mb-6 flex items-center gap-2 text-xs" aria-label="Setup progress">
        {STEPS.map((s, i) => (
          <li key={s} className="flex flex-1 items-center gap-2">
            <span
              className={cx(
                'flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-semibold',
                i <= step ? 'bg-brand-600 text-white' : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400',
              )}
              aria-current={i === step ? 'step' : undefined}
            >
              {i + 1}
            </span>
            <span className={cx('hidden sm:inline', i === step ? 'font-semibold' : 'text-slate-500')}>{s}</span>
            {i < STEPS.length - 1 && <span className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />}
          </li>
        ))}
      </ol>

      {step === 0 && (
        <div className="space-y-4">
          <p className="text-sm text-slate-600 dark:text-slate-400">
            A few questions so the first quote is priced correctly. Everything stays on this device, and you can change it all later in Settings.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Business name">{(id) => <TextInput id={id} value={company.name} onChange={(name) => setCompany({ ...company, name })} />}</Field>
            <Field label="Email (shown on quotes)">
              {(id) => <TextInput id={id} value={company.email} onChange={(email) => setCompany({ ...company, email })} />}
            </Field>
            <Field label="Currency">
              {(id) => (
                <Select
                  id={id}
                  value={pricing.currency}
                  onChange={(currency) => setPricing({ ...pricing, currency })}
                  options={CURRENCIES.map((c) => ({ value: c, label: c }))}
                />
              )}
            </Field>
            <Field label="Brand color">
              {(id) => (
                <input
                  id={id}
                  type="color"
                  value={company.brandColor}
                  onChange={(e) => setCompany({ ...company, brandColor: e.target.value })}
                  className="h-9 w-full rounded-md border border-slate-300 dark:border-slate-700"
                />
              )}
            </Field>
          </div>
        </div>
      )}

      {step === 1 && (
        <div className="space-y-4">
          <p className="text-sm text-slate-600 dark:text-slate-400">Pick the printer closest to yours, then adjust. You can add more machines later.</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {machines.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => {
                  setMachine(m);
                  setMaterial(
                    materials.find((x) => x.id === settings.defaultMaterialId && x.technology === m.technology) ??
                      materials.find((x) => x.technology === m.technology) ??
                      material,
                  );
                }}
                className={cx(
                  'rounded-lg border p-3 text-left text-sm transition',
                  machine.id === m.id ? 'border-brand-500 bg-brand-50 dark:bg-brand-700/10' : 'border-slate-200 hover:border-slate-300 dark:border-slate-800',
                )}
              >
                <span className="block font-medium">{m.name}</span>
                <span className="text-xs text-slate-500">{TECH_LABEL[m.technology]}</span>
              </button>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Name">{(id) => <TextInput id={id} value={machine.name} onChange={(name) => setMachine({ ...machine, name })} />}</Field>
            <Field label="Purchase price">
              {(id) => <NumberInput id={id} value={machine.purchasePrice} min={0} onChange={(purchasePrice) => setMachine({ ...machine, purchasePrice })} />}
            </Field>
            <Field label="Average power">
              {(id) => <NumberInput id={id} value={machine.powerW} min={0} suffix="W" onChange={(powerW) => setMachine({ ...machine, powerW })} />}
            </Field>
            <Field label="Build X">
              {(id) => (
                <NumberInput
                  id={id}
                  value={machine.buildVolume.x}
                  min={1}
                  suffix="mm"
                  onChange={(x) => setMachine({ ...machine, buildVolume: { ...machine.buildVolume, x } })}
                />
              )}
            </Field>
            <Field label="Build Y">
              {(id) => (
                <NumberInput
                  id={id}
                  value={machine.buildVolume.y}
                  min={1}
                  suffix="mm"
                  onChange={(y) => setMachine({ ...machine, buildVolume: { ...machine.buildVolume, y } })}
                />
              )}
            </Field>
            <Field label="Build Z">
              {(id) => (
                <NumberInput
                  id={id}
                  value={machine.buildVolume.z}
                  min={1}
                  suffix="mm"
                  onChange={(z) => setMachine({ ...machine, buildVolume: { ...machine.buildVolume, z } })}
                />
              )}
            </Field>
          </div>
          <p className="text-xs text-slate-500">
            Machine rate: <b>{money(machineHourlyRate(machine))}/h</b> over {machine.lifespanYears} years at {machine.utilizationPct}% utilization, with{' '}
            {money(machine.maintenancePerYear)}/year maintenance.
          </p>
        </div>
      )}

      {step === 2 && (
        <div className="space-y-4">
          <p className="text-sm text-slate-600 dark:text-slate-400">Your most common {machine.technology} material.</p>
          <div className="grid gap-2 sm:grid-cols-3">
            {compatible.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setMaterial(m)}
                className={cx(
                  'rounded-lg border p-3 text-left text-sm transition',
                  material.id === m.id ? 'border-brand-500 bg-brand-50 dark:bg-brand-700/10' : 'border-slate-200 hover:border-slate-300 dark:border-slate-800',
                )}
              >
                <span className="mr-2 inline-block h-3 w-3 rounded-full align-middle" style={{ background: m.color }} />
                {m.name}
              </button>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Priced per">
              {(id) => (
                <Select
                  id={id}
                  value={material.priceUnit}
                  onChange={(priceUnit) => setMaterial({ ...material, priceUnit })}
                  options={[
                    { value: 'kg', label: 'Kilogram' },
                    { value: 'spool', label: 'Spool / bottle' },
                    { value: 'liter', label: 'Liter' },
                  ]}
                />
              )}
            </Field>
            <Field label="Price">
              {(id) => <NumberInput id={id} value={material.price} min={0} onChange={(price) => setMaterial({ ...material, price })} />}
            </Field>
            {material.priceUnit === 'spool' && (
              <Field label="Spool weight">
                {(id) => (
                  <NumberInput
                    id={id}
                    value={material.spoolWeightG}
                    min={1}
                    suffix="g"
                    onChange={(spoolWeightG) => setMaterial({ ...material, spoolWeightG })}
                  />
                )}
              </Field>
            )}
            <Field label="Density">
              {(id) => <NumberInput id={id} value={material.density} min={0.1} suffix="g/cm³" onChange={(density) => setMaterial({ ...material, density })} />}
            </Field>
            <Field label="Waste">
              {(id) => <NumberInput id={id} value={material.wastePct} min={0} suffix="%" onChange={(wastePct) => setMaterial({ ...material, wastePct })} />}
            </Field>
          </div>
          <p className="text-xs text-slate-500">Works out to {money(materialPricePerGram(material) * 1000)} per kg.</p>
        </div>
      )}

      {step === 3 && <PricingForm p={pricing} onChange={(p) => setPricing({ ...pricing, ...p })} />}

      {step === 4 && (
        <div className="space-y-3 text-sm">
          <p>You are ready to quote. Drop an STL, 3MF, OBJ or STEP file onto the workspace to start.</p>
          <ul className="list-inside list-disc space-y-1 text-slate-600 dark:text-slate-400">
            <li>
              {machine.name}: {money(machineHourlyRate(machine))}/h machine rate
            </li>
            <li>
              {material.name}: {money(materialPricePerGram(material) * 1000)}/kg
            </li>
            <li>
              Labor {money(pricing.laborRate)}/h, {pricing.mode === 'markup' ? `${pricing.markupPct}% markup` : `${pricing.marginPct}% margin`}, minimum order{' '}
              {money(pricing.minOrderCharge)}
            </li>
          </ul>
          <p className="text-xs text-slate-500">
            Print times are estimates. After a few real prints, set each machine's time calibration factor in Settings for tighter quotes.
          </p>
        </div>
      )}

      <div className="mt-6 flex items-center justify-between border-t border-slate-200 pt-4 dark:border-slate-800">
        <Button variant="ghost" onClick={skip}>
          Skip setup
        </Button>
        <div className="flex gap-2">
          {step > 0 && <Button onClick={() => setStep(step - 1)}>Back</Button>}
          {step < STEPS.length - 1 ? (
            <Button variant="primary" onClick={() => setStep(step + 1)}>
              Next
            </Button>
          ) : (
            <Button variant="primary" icon="check" onClick={finish}>
              Start quoting
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}
