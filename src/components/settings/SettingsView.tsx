import { useEffect, useState, type ReactNode } from 'react';
import { useApp } from '../../store/app';
import { useMoney, useProfiles } from '../../hooks/useQuote';
import type { AppSettings, CompanyInfo, LengthUnit, PricingSettings } from '../../types';
import { db, pruneOrphanModels } from '../../lib/db';
import { makeBackup, parseBackup } from '../../lib/export/data';
import { isTauri, readFileAsDataUrl, saveFile } from '../../lib/platform';
import { currentAuth, driveAvailable, driveConfigured, getAccessToken, onAuthChange, signOut, uploadFile } from '../../lib/drive/google';
import { Button, Field, NumberInput, Select, TextArea, TextInput, Toggle, cx } from '../common/ui';
import { Icon } from '../common/Icon';
import { MachinesEditor, MaterialsEditor, QualitiesEditor } from './ProfileEditors';

export const CURRENCIES = ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'NZD', 'CHF', 'SEK', 'NOK', 'DKK', 'PLN', 'CZK', 'JPY', 'CNY', 'INR', 'SGD', 'HKD', 'KRW', 'BRL', 'MXN', 'ZAR', 'AED'];

const TABS = [
  { id: 'company', label: 'Company', icon: 'user' },
  { id: 'pricing', label: 'Pricing', icon: 'chart' },
  { id: 'machines', label: 'Machines', icon: 'cube' },
  { id: 'materials', label: 'Materials', icon: 'layers' },
  { id: 'quality', label: 'Quality presets', icon: 'grid' },
  { id: 'data', label: 'Data and backup', icon: 'download' },
  { id: 'integrations', label: 'Integrations', icon: 'drive' },
];

function Card({ title, children, note }: { title: string; children: ReactNode; note?: ReactNode }) {
  return (
    <section className="card space-y-4 p-5">
      <div>
        <h2 className="text-base font-semibold">{title}</h2>
        {note && <p className="mt-0.5 text-xs text-slate-500">{note}</p>}
      </div>
      {children}
    </section>
  );
}

/** Convert any image (including SVG) to a PNG data URL no larger than maxPx, for the PDF header. */
export async function logoToPng(file: File, maxPx = 600): Promise<string> {
  const src = await readFileAsDataUrl(file);
  const img = new Image();
  await new Promise((res, rej) => {
    img.onload = res;
    img.onerror = () => rej(new Error('Could not read that image.'));
    img.src = src;
  });
  const scale = Math.min(1, maxPx / Math.max(img.naturalWidth || maxPx, img.naturalHeight || maxPx));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round((img.naturalWidth || maxPx) * scale));
  c.height = Math.max(1, Math.round((img.naturalHeight || maxPx) * scale));
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/png');
}

export function CompanyForm({ s, onCompany, onSettings }: { s: AppSettings; onCompany: (p: Partial<CompanyInfo>) => void; onSettings: (p: Partial<AppSettings>) => void }) {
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
              {c.logoDataUrl ? <img src={c.logoDataUrl} alt="Company logo" className="max-h-full max-w-full" /> : <span className="text-xs text-slate-400">No logo</span>}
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
              <input id={id} type="color" value={c.brandColor} onChange={(e) => onCompany({ brandColor: e.target.value })} className="h-9 w-14 rounded-md border border-slate-300 dark:border-slate-700" />
              <TextInput value={c.brandColor} onChange={(brandColor) => onCompany({ brandColor })} className="w-28" />
            </div>
          )}
        </Field>
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        <Field label="Quote number prefix">{(id) => <TextInput id={id} value={s.quotePrefix} onChange={(quotePrefix) => onSettings({ quotePrefix })} />}</Field>
        <Field label="Next quote number">{(id) => <NumberInput id={id} value={s.nextQuoteNumber} min={1} step={1} onChange={(v) => onSettings({ nextQuoteNumber: Math.round(v) })} />}</Field>
        <Field label="Quotes valid for">{(id) => <NumberInput id={id} value={s.validityDays} min={1} suffix="days" onChange={(validityDays) => onSettings({ validityDays: Math.round(validityDays) })} />}</Field>
      </div>
      <Field label="Default terms">{(id) => <TextArea id={id} rows={4} value={s.defaultTerms} onChange={(defaultTerms) => onSettings({ defaultTerms })} />}</Field>
    </div>
  );
}

function PNum({ p, onChange, k, label, suffix, hint, min = 0, max }: { p: PricingSettings; onChange: (patch: Partial<PricingSettings>) => void; k: keyof PricingSettings; label: string; suffix?: string; hint?: string; min?: number; max?: number }) {
  return (
    <Field label={label} hint={hint}>
      {(id) => <NumberInput id={id} value={p[k] as number} min={min} max={max} suffix={suffix} onChange={(v) => onChange({ [k]: v } as Partial<PricingSettings>)} />}
    </Field>
  );
}

export function PricingForm({ p, onChange }: { p: PricingSettings; onChange: (patch: Partial<PricingSettings>) => void }) {
  return (
    <div className="space-y-5">
      <div className="grid gap-3 md:grid-cols-3">
        <Field label="Currency" hint="All prices you enter are in this currency">
          {(id) => <Select id={id} value={CURRENCIES.includes(p.currency) ? p.currency : 'USD'} onChange={(currency) => onChange({ currency })} options={CURRENCIES.map((c) => ({ value: c, label: c }))} />}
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
        {p.mode === 'markup' ? <PNum p={p} onChange={onChange} k="markupPct" label="Markup" suffix="%" hint="Price = cost x (1 + markup)" /> : <PNum p={p} onChange={onChange} k="marginPct" label="Margin" suffix="%" max={95} hint="Price = cost / (1 - margin)" />}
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
              <NumberInput aria-label="Minimum quantity" className="w-28" value={t.minQty} min={1} suffix="pcs" onChange={(minQty) => onChange({ tiers: p.tiers.map((x, j) => (j === i ? { ...x, minQty: Math.round(minQty) } : x)) })} />
              <NumberInput aria-label="Discount" className="w-28" value={t.discountPct} min={0} max={100} suffix="% off" onChange={(discountPct) => onChange({ tiers: p.tiers.map((x, j) => (j === i ? { ...x, discountPct } : x)) })} />
              <Button variant="ghost" size="sm" icon="trash" aria-label="Remove tier" onClick={() => onChange({ tiers: p.tiers.filter((_, j) => j !== i) })} />
            </div>
          ))}
          <Button size="sm" icon="plus" onClick={() => onChange({ tiers: [...p.tiers, { minQty: (p.tiers.at(-1)?.minQty ?? 5) * 2, discountPct: (p.tiers.at(-1)?.discountPct ?? 0) + 5 }] })}>
            Add tier
          </Button>
        </div>
      </div>
    </div>
  );
}

function DataPanel() {
  const settings = useApp((s) => s.settings);
  const replaceAll = useApp((s) => s.replaceAll);
  const toast = useApp((s) => s.toast);
  const currentModels = useApp((s) => s.models);
  const [includeModels, setIncludeModels] = useState(true);
  const [mode, setMode] = useState<'merge' | 'replace'>('merge');
  const [usage, setUsage] = useState<string>('');

  useEffect(() => {
    navigator.storage?.estimate?.().then((e) => setUsage(`${((e.usage ?? 0) / 1e6).toFixed(1)} MB used of ${((e.quota ?? 0) / 1e9).toFixed(1)} GB available`));
  }, []);

  const build = async () => {
    const [machines, materials, qualities, quotes, models] = await Promise.all([db.machines.toArray(), db.materials.toArray(), db.qualities.toArray(), db.quotes.toArray(), includeModels ? db.models.toArray() : Promise.resolve(undefined)]);
    return makeBackup({ settings, machines, materials, qualities, quotes }, models);
  };

  const doImport = async (file: File) => {
    try {
      const { backup, models } = parseBackup(await file.text());
      if (mode === 'replace' && !confirm('Replace ALL settings, profiles, quotes and models on this device with the backup?')) return;
      await db.transaction('rw', [db.quotes, db.models], async () => {
        if (mode === 'replace') await Promise.all([db.quotes.clear(), db.models.clear()]);
        await db.quotes.bulkPut(backup.quotes);
        if (models.length) await db.models.bulkPut(models);
      });
      if (mode === 'replace') {
        await replaceAll({ settings: { ...backup.settings, id: 'app', onboarded: true }, machines: backup.machines, materials: backup.materials, qualities: backup.qualities });
      } else {
        await Promise.all([db.machines.bulkPut(backup.machines), db.materials.bulkPut(backup.materials), db.qualities.bulkPut(backup.qualities)]);
        const [machines, materials, qualities] = await Promise.all([db.machines.toArray(), db.materials.toArray(), db.qualities.toArray()]);
        await replaceAll({ settings, machines, materials, qualities });
      }
      toast({ kind: 'success', text: `Imported ${backup.quotes.length} quote(s)${models.length ? ` and ${models.length} model(s)` : ''}.` });
    } catch (e) {
      toast({ kind: 'error', text: e instanceof Error ? e.message : String(e) }, 8000);
    }
  };

  return (
    <div className="space-y-6">
      <Card title="Export backup" note="One JSON file with settings, machines, materials, quality presets and quotes. Include models to restore 3D previews.">
        <Toggle checked={includeModels} onChange={setIncludeModels} label="Include 3D models (larger file)" />
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" icon="download" onClick={async () => saveFile(new Blob([JSON.stringify(await build())], { type: 'application/json' }), `printquote-backup-${new Date().toISOString().slice(0, 10)}.json`)}>
            Download backup
          </Button>
          {driveAvailable() && (
            <Button
              icon="drive"
              onClick={async () => {
                try {
                  await uploadFile(`printquote-backup-${new Date().toISOString().slice(0, 10)}.json`, new Blob([JSON.stringify(await build())], { type: 'application/json' }), 'application/json');
                  toast({ kind: 'success', text: 'Backup saved to Google Drive.' });
                } catch (e) {
                  toast({ kind: 'error', text: e instanceof Error ? e.message : String(e) });
                }
              }}
            >
              Save to Drive
            </Button>
          )}
        </div>
      </Card>
      <Card title="Import backup">
        <Select
          aria-label="Import mode"
          className="max-w-sm"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'merge', label: 'Merge: add and update, keep my settings' },
            { value: 'replace', label: 'Replace everything with the backup' },
          ]}
        />
        <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-md border border-slate-300 px-3 text-sm hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800">
          <Icon name="upload" /> Choose backup file
          <input type="file" accept="application/json,.json" className="sr-only" onChange={(e) => e.target.files?.[0] && void doImport(e.target.files[0])} />
        </label>
      </Card>
      <Card title="Storage" note={usage || 'Everything is stored locally in this browser (IndexedDB). Nothing is uploaded unless you use Google Drive.'}>
        <div className="flex flex-wrap gap-2">
          <Button
            onClick={async () => {
              const n = await pruneOrphanModels(new Set(Object.keys(currentModels)));
              toast({ kind: 'success', text: `Removed ${n} unused model(s).` });
            }}
          >
            Clean up unused models
          </Button>
          <Button
            variant="danger"
            icon="trash"
            onClick={async () => {
              if (!confirm('Delete ALL data on this device: settings, profiles, quotes and models? Export a backup first.')) return;
              await db.delete();
              location.reload();
            }}
          >
            Reset app
          </Button>
        </div>
      </Card>
    </div>
  );
}

function IntegrationsPanel() {
  const [auth, setAuth] = useState(currentAuth());
  const toast = useApp((s) => s.toast);
  useEffect(() => {
    const off = onAuthChange(setAuth);
    return () => {
      off();
    };
  }, []);
  return (
    <div className="space-y-6">
      <Card title="Google Drive" note="Import models from Drive and save quote PDFs and backups to it. Uses the drive.file scope: the app only sees files you pick or files it created.">
        {isTauri() ? (
          <p className="text-sm text-slate-500">Drive is available in the web app. In the desktop app, save files locally and sync them with Google Drive for desktop.</p>
        ) : !driveConfigured() ? (
          <p className="text-sm text-slate-500">
            Not configured in this build. Set <code className="kbd">VITE_GOOGLE_CLIENT_ID</code> and <code className="kbd">VITE_GOOGLE_API_KEY</code> and rebuild (see README, Google Drive setup).
          </p>
        ) : auth ? (
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-sm">
              Connected{auth.email ? ` as ${auth.email}` : ''}. Session expires {new Date(auth.expiresAt).toLocaleTimeString()}.
            </span>
            <Button icon="logout" onClick={() => void signOut()}>
              Sign out
            </Button>
          </div>
        ) : (
          <Button
            icon="drive"
            onClick={async () => {
              try {
                await getAccessToken();
              } catch (e) {
                toast({ kind: 'error', text: e instanceof Error ? e.message : String(e) });
              }
            }}
          >
            Connect Google Drive
          </Button>
        )}
      </Card>
      <Card title="Desktop slicer" note="In the desktop app, each FDM machine can point to a PrusaSlicer or OrcaSlicer executable (Settings, Machines). The Part panel then offers exact numbers from the slicer and falls back to the estimate if slicing fails.">
        <p className="text-sm">{isTauri() ? 'You are running the desktop app. Configure the slicer per machine.' : 'You are running the web app; the slicer bridge is not available here.'}</p>
      </Card>
    </div>
  );
}

export function SettingsView() {
  const tab = useApp((s) => s.settingsTab);
  const setView = useApp((s) => s.setView);
  const settings = useApp((s) => s.settings);
  const update = useApp((s) => s.updateSettings);
  const { machines, materials, qualities } = useProfiles();
  const money = useMoney();
  const dm = machines.find((m) => m.id === settings.defaultMachineId) ?? machines[0];

  return (
    <div className="mx-auto grid max-w-7xl gap-4 p-4 md:grid-cols-[220px_1fr]">
      <nav aria-label="Settings sections" className="flex gap-1 overflow-x-auto md:flex-col">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setView('settings', t.id)}
            className={cx('flex items-center gap-2 whitespace-nowrap rounded-md px-3 py-2 text-left text-sm transition', tab === t.id ? 'bg-brand-600 text-white' : 'hover:bg-slate-100 dark:hover:bg-slate-800')}
          >
            <Icon name={t.icon} />
            {t.label}
          </button>
        ))}
      </nav>
      <div className="min-w-0 space-y-4">
        {tab === 'company' && (
          <Card title="Company and branding" note="Shown on quote PDFs.">
            <CompanyForm s={settings} onCompany={(p) => update({ company: { ...settings.company, ...p } })} onSettings={update} />
          </Card>
        )}
        {tab === 'pricing' && (
          <>
            <Card title="Pricing" note={`Example: a part costing ${money(10)} sells for ${money(settings.pricing.mode === 'markup' ? 10 * (1 + settings.pricing.markupPct / 100) : 10 / (1 - settings.pricing.marginPct / 100))} before tax.`}>
              <PricingForm p={settings.pricing} onChange={(p) => update({ pricing: { ...settings.pricing, ...p } })} />
            </Card>
            <Card title="Defaults and analysis">
              <div className="grid gap-3 md:grid-cols-3">
                <Field label="Default machine">{(id) => <Select id={id} value={dm?.id ?? ''} onChange={(defaultMachineId) => update({ defaultMachineId })} options={machines.map((m) => ({ value: m.id, label: m.name }))} />}</Field>
                <Field label="Default material">
                  {(id) => <Select id={id} value={settings.defaultMaterialId} onChange={(defaultMaterialId) => update({ defaultMaterialId })} options={[{ value: '', label: 'First compatible' }, ...materials.filter((m) => m.technology === dm?.technology).map((m) => ({ value: m.id, label: m.name }))]} />}
                </Field>
                <Field label="Default quality">
                  {(id) => <Select id={id} value={settings.defaultQualityId} onChange={(defaultQualityId) => update({ defaultQualityId })} options={[{ value: '', label: 'Standard' }, ...qualities.filter((q) => q.technology === dm?.technology).map((q) => ({ value: q.id, label: q.name }))]} />}
                </Field>
                <Field label="Overhang angle" hint="Degrees from vertical. Steeper faces get support. Re-analyzes open models.">
                  {(id) => <NumberInput id={id} value={settings.overhangAngle} min={10} max={89} suffix="°" onChange={(overhangAngle) => update({ overhangAngle })} />}
                </Field>
                <Field label="Units for STL/OBJ" hint="These formats carry no units">
                  {(id) => (
                    <Select<LengthUnit>
                      id={id}
                      value={settings.defaultUnit}
                      onChange={(defaultUnit) => update({ defaultUnit })}
                      options={[
                        { value: 'mm', label: 'Millimetres' },
                        { value: 'cm', label: 'Centimetres' },
                        { value: 'in', label: 'Inches' },
                      ]}
                    />
                  )}
                </Field>
              </div>
            </Card>
          </>
        )}
        {tab === 'machines' && (
          <Card title="Machines">
            <MachinesEditor />
          </Card>
        )}
        {tab === 'materials' && (
          <Card title="Materials">
            <MaterialsEditor />
          </Card>
        )}
        {tab === 'quality' && (
          <Card title="Quality presets" note="Draft, Standard and Fine are provided per technology. Lines can override layer height, infill and supports.">
            <QualitiesEditor />
          </Card>
        )}
        {tab === 'data' && <DataPanel />}
        {tab === 'integrations' && <IntegrationsPanel />}
      </div>
    </div>
  );
}
