import { useApp } from '../../store/app';
import type { AppSettings, CompanyInfo, PricingSettings } from '../../types';
import { CURRENCIES } from '../../lib/currencies';
import { logoToPng } from '../../lib/images';
import { Button, Field, NumberInput, Select, TextArea, TextInput, Toggle } from '../common/ui';

export function CompanyForm({
  s,
  onCompany,
  onSettings,
}: {
  s: AppSettings;
  onCompany: (p: Partial<CompanyInfo>) => void;
  onSettings: (p: Partial<AppSettings>) => void;
}) {
  const c = s.company;
  const toast = useApp((st) => st.toast);
  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Business name">{(id) => <TextInput id={id} value={c.name} onChange={(name) => onCompany({ name })} />}</Field>
        <Field label="Email">{(id) => <TextInput id={id} type="email" value={c.email} onChange={(email) => onCompany({ email })} />}</Field>
        <Field label="Phone">{(id) => <TextInput id={id} value={c.phone} onChange={(phone) => onCompany({ phone })} />}</Field>
        <Field label="Website">{(id) => <TextInput id={id} value={c.website} onChange={(website) => onCompany({ website })} />}</Field>
        <Field label="Address">{(id) => <TextArea id={id} rows={2} value={c.address} onChange={(address) => onCompany({ address })} />}</Field>
        <Field label="Tax / VAT ID">{(id) => <TextInput id={id} value={c.taxId} onChange={(taxId) => onCompany({ taxId })} />}</Field>
      </div>
      <div className="flex flex-wrap items-end gap-4">
        <div>
          <span className="label">Logo</span>
          <div className="flex items-center gap-3">
            <div className="flex h-14 w-28 items-center justify-center overflow-hidden rounded-md border border-slate-200 bg-white dark:border-slate-700">
              {c.logoDataUrl ? (
                <img src={c.logoDataUrl} alt="Company logo" className="max-h-full max-w-full" />
              ) : (
                <span className="text-xs text-slate-400">No logo</span>
              )}
            </div>
            <label className="inline-flex h-9 cursor-pointer items-center rounded-md border border-slate-300 px-3 text-sm hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800">
              Upload
              <input
                type="file"
                accept="image/png,image/jpeg,image/svg+xml,image/webp"
                className="sr-only"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  try {
                    onCompany({ logoDataUrl: await logoToPng(f) });
                  } catch (err) {
                    toast({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
                  }
                }}
              />
            </label>
            {c.logoDataUrl && (
              <Button variant="ghost" onClick={() => onCompany({ logoDataUrl: '' })}>
                Remove
              </Button>
            )}
          </div>
        </div>
        <Field label="Brand color">
          {(id) => (
            <div className="flex items-center gap-2">
              <input
                id={id}
                type="color"
                value={c.brandColor}
                onChange={(e) => onCompany({ brandColor: e.target.value })}
                className="h-9 w-14 rounded-md border border-slate-300 dark:border-slate-700"
              />
              <TextInput value={c.brandColor} onChange={(brandColor) => onCompany({ brandColor })} className="w-28" />
            </div>
          )}
        </Field>
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        <Field label="Quote number prefix">{(id) => <TextInput id={id} value={s.quotePrefix} onChange={(quotePrefix) => onSettings({ quotePrefix })} />}</Field>
        <Field label="Next quote number">
          {(id) => <NumberInput id={id} value={s.nextQuoteNumber} min={1} step={1} onChange={(v) => onSettings({ nextQuoteNumber: Math.round(v) })} />}
        </Field>
        <Field label="Quotes valid for">
          {(id) => (
            <NumberInput
              id={id}
              value={s.validityDays}
              min={1}
              suffix="days"
              onChange={(validityDays) => onSettings({ validityDays: Math.round(validityDays) })}
            />
          )}
        </Field>
      </div>
      <Field label="Default terms">
        {(id) => <TextArea id={id} rows={4} value={s.defaultTerms} onChange={(defaultTerms) => onSettings({ defaultTerms })} />}
      </Field>
    </div>
  );
}

function PNum({
  p,
  onChange,
  k,
  label,
  suffix,
  hint,
  min = 0,
  max,
}: {
  p: PricingSettings;
  onChange: (patch: Partial<PricingSettings>) => void;
  k: keyof PricingSettings;
  label: string;
  suffix?: string;
  hint?: string;
  min?: number;
  max?: number;
}) {
  return (
    <Field label={label} hint={hint}>
      {(id) => (
        <NumberInput id={id} value={p[k] as number} min={min} max={max} suffix={suffix} onChange={(v) => onChange({ [k]: v } as Partial<PricingSettings>)} />
      )}
    </Field>
  );
}

export function PricingForm({ p, onChange }: { p: PricingSettings; onChange: (patch: Partial<PricingSettings>) => void }) {
  return (
    <div className="space-y-5">
      <div className="grid gap-3 md:grid-cols-3">
        <Field label="Currency" hint="All prices you enter are in this currency">
          {(id) => (
            <Select
              id={id}
              value={CURRENCIES.includes(p.currency) ? p.currency : 'USD'}
              onChange={(currency) => onChange({ currency })}
              options={CURRENCIES.map((c) => ({ value: c, label: c }))}
            />
          )}
        </Field>
        <Field label="Number format (locale)" hint="For example en-US, de-DE, en-GB">
          {(id) => <TextInput id={id} value={p.locale} onChange={(locale) => onChange({ locale })} />}
        </Field>
        <Field label="Pricing method">
          {(id) => (
            <Select
              id={id}
              value={p.mode}
              onChange={(mode) => onChange({ mode })}
              options={[
                { value: 'markup', label: 'Markup on cost' },
                { value: 'margin', label: 'Target gross margin' },
              ]}
            />
          )}
        </Field>
        {p.mode === 'markup' ? (
          <PNum p={p} onChange={onChange} k="markupPct" label="Markup" suffix="%" hint="Price = cost x (1 + markup)" />
        ) : (
          <PNum p={p} onChange={onChange} k="marginPct" label="Margin" suffix="%" max={95} hint="Price = cost / (1 - margin)" />
        )}
        <PNum p={p} onChange={onChange} k="minOrderCharge" label="Minimum order" />
        <PNum p={p} onChange={onChange} k="rushMultiplier" label="Rush multiplier" suffix="x" min={1} />
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        <PNum p={p} onChange={onChange} k="laborRate" label="Labor rate" suffix="/h" />
        <PNum p={p} onChange={onChange} k="setupMinutesPerJob" label="Setup per job" suffix="min" hint="Quoting, file checks, slicing" />
        <PNum p={p} onChange={onChange} k="setupMinutesPerLine" label="Setup per plate" suffix="min" hint="Plate prep and removal, spread over parts on it" />
        <PNum p={p} onChange={onChange} k="postProcessMinutesPerPart" label="Default post-processing" suffix="min" hint="Per part, for new lines" />
        <PNum p={p} onChange={onChange} k="electricityRate" label="Electricity" suffix="/kWh" />
        <PNum p={p} onChange={onChange} k="failureRatePct" label="Failure rate" suffix="%" max={90} hint="Adds the expected reprint cost" />
        <PNum p={p} onChange={onChange} k="packagingPerJob" label="Packaging per job" />
        <PNum p={p} onChange={onChange} k="shippingPerJob" label="Default shipping" hint="Passed through without markup" />
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        <Field label="Tax label">{(id) => <TextInput id={id} value={p.taxLabel} onChange={(taxLabel) => onChange({ taxLabel })} />}</Field>
        <PNum p={p} onChange={onChange} k="taxPct" label="Tax / VAT rate" suffix="%" />
        <div className="flex items-end pb-2">
          <Toggle checked={p.taxShipping} onChange={(taxShipping) => onChange({ taxShipping })} label="Tax shipping" />
        </div>
      </div>
      <div>
        <h3 className="mb-2 text-sm font-semibold">Quantity discount tiers</h3>
        <div className="space-y-2">
          {p.tiers.map((t, i) => (
            <div key={i} className="flex items-center gap-2 text-sm">
              <span className="w-16 text-slate-500">From</span>
              <NumberInput
                aria-label="Minimum quantity"
                className="w-28"
                value={t.minQty}
                min={1}
                suffix="pcs"
                onChange={(minQty) => onChange({ tiers: p.tiers.map((x, j) => (j === i ? { ...x, minQty: Math.round(minQty) } : x)) })}
              />
              <NumberInput
                aria-label="Discount"
                className="w-28"
                value={t.discountPct}
                min={0}
                max={100}
                suffix="% off"
                onChange={(discountPct) => onChange({ tiers: p.tiers.map((x, j) => (j === i ? { ...x, discountPct } : x)) })}
              />
              <Button variant="ghost" size="sm" icon="trash" aria-label="Remove tier" onClick={() => onChange({ tiers: p.tiers.filter((_, j) => j !== i) })} />
            </div>
          ))}
          <Button
            size="sm"
            icon="plus"
            onClick={() =>
              onChange({ tiers: [...p.tiers, { minQty: (p.tiers.at(-1)?.minQty ?? 5) * 2, discountPct: (p.tiers.at(-1)?.discountPct ?? 0) + 5 }] })
            }
          >
            Add tier
          </Button>
        </div>
      </div>
    </div>
  );
}
