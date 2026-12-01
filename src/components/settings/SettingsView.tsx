import { useEffect, useState, type ReactNode } from 'react';
import { useApp } from '../../store/app';
import { useMoney, useProfiles } from '../../hooks/useQuote';
import type { LengthUnit } from '../../types';
import { db, pruneOrphanModels } from '../../lib/db';
import { makeBackup, parseBackup } from '../../lib/export/data';
import { confirmAction, isTauri, saveFile } from '../../lib/platform';
import { currentAuth, driveAvailable, driveConfigured, getAccessToken, onAuthChange, signOut, uploadFile } from '../../lib/drive/google';
import { Button, Field, NumberInput, Select, TextInput, Toggle } from '../common/ui';
import { cx } from '../common/cx';
import { Icon } from '../common/Icon';
import { MachinesEditor, MaterialsEditor, QualitiesEditor } from './ProfileEditors';
import { CompanyForm, PricingForm } from './forms';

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
    const [machines, materials, qualities, quotes, models] = await Promise.all([
      db.machines.toArray(),
      db.materials.toArray(),
      db.qualities.toArray(),
      db.quotes.toArray(),
      includeModels ? db.models.toArray() : Promise.resolve(undefined),
    ]);
    return makeBackup({ settings, machines, materials, qualities, quotes }, models);
  };

  const doImport = async (file: File) => {
    try {
      const { backup, models } = parseBackup(await file.text());
      if (mode === 'replace' && !(await confirmAction('Replace ALL settings, profiles, quotes and models on this device with the backup?'))) return;
      await db.transaction('rw', [db.quotes, db.models], async () => {
        if (mode === 'replace') await Promise.all([db.quotes.clear(), db.models.clear()]);
        await db.quotes.bulkPut(backup.quotes);
        if (models.length) await db.models.bulkPut(models);
      });
      if (mode === 'replace') {
        await replaceAll({
          settings: { ...backup.settings, id: 'app', onboarded: true },
          machines: backup.machines,
          materials: backup.materials,
          qualities: backup.qualities,
        });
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
          <Button
            variant="primary"
            icon="download"
            onClick={async () =>
              saveFile(
                new Blob([JSON.stringify(await build())], { type: 'application/json' }),
                `printquote-backup-${new Date().toISOString().slice(0, 10)}.json`,
              )
            }
          >
            Download backup
          </Button>
          {driveAvailable() && (
            <Button
              icon="drive"
              onClick={async () => {
                try {
                  await uploadFile(
                    `printquote-backup-${new Date().toISOString().slice(0, 10)}.json`,
                    new Blob([JSON.stringify(await build())], { type: 'application/json' }),
                    'application/json',
                  );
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
              if (!(await confirmAction('Delete ALL data on this device: settings, profiles, quotes and models? Export a backup first.'))) return;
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

function SlicingServerCard() {
  const settings = useApp((s) => s.settings);
  const update = useApp((s) => s.updateSettings);
  const info = useApp((s) => s.serverInfo);
  const load = useApp((s) => s.loadServerInfo);
  const [busy, setBusy] = useState(false);
  const svc = settings.slicerService;
  const set = (patch: Partial<typeof svc>) => void update({ slicerService: { ...svc, ...patch } });
  const test = async () => {
    setBusy(true);
    try {
      await load(true);
    } catch {
      /* shown below */
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card
      title="Slicing server"
      note="Sends each FDM part (as an STL) to a server that slices it with PrusaSlicer and returns print time and filament. EncloSURE provides one at /api/slice. Parts are not stored on the server."
    >
      <Toggle checked={svc.enabled} onChange={(enabled) => set({ enabled })} label="Slice parts on the server" />
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Slice endpoint" hint="Relative to this page or a full URL, for example /api/slice" className="min-w-[260px] flex-1">
          {(id) => <TextInput id={id} value={svc.url} onChange={(url) => set({ url })} placeholder="/api/slice" />}
        </Field>
        <Button onClick={test} disabled={!svc.url || busy}>
          {busy ? 'Checking...' : 'Test'}
        </Button>
      </div>
      {info?.url === svc.url.trim() &&
        (info.info ? (
          <p className="text-sm">
            {info.info.slicer ? 'Connected. The server has PrusaSlicer.' : 'Connected, but the server has no slicer installed.'} Printer profiles:{' '}
            {info.info.printers.map((p) => p.name).join(', ') || 'none'}.
          </p>
        ) : (
          <p className="text-sm text-red-700 dark:text-red-400">{info.error}</p>
        ))}
    </Card>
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
      <Card
        title="Google Drive"
        note="Import models from Drive and save quote PDFs and backups to it. Uses the drive.file scope: the app only sees files you pick or files it created."
      >
        {isTauri() ? (
          <p className="text-sm text-slate-500">
            Drive is available in the web app. In the desktop app, save files locally and sync them with Google Drive for desktop.
          </p>
        ) : !driveConfigured() ? (
          <p className="text-sm text-slate-500">
            Not configured in this build. Set <code className="kbd">VITE_GOOGLE_CLIENT_ID</code> and <code className="kbd">VITE_GOOGLE_API_KEY</code> and
            rebuild (see README, Google Drive setup).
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
      <SlicingServerCard />
      <Card
        title="Slicer on this computer (desktop app)"
        note="In the desktop app, each FDM machine can point to PrusaSlicer, OrcaSlicer or Bambu Studio (Settings, Machines). Every part is then sliced on this computer, and the estimate is used if slicing fails."
      >
        <p className="text-sm">
          {isTauri()
            ? 'You are running the desktop app. Set the slicer per machine.'
            : 'You are running the web app, so the slicing server is the way to get real slicer numbers here.'}
        </p>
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
            className={cx(
              'flex items-center gap-2 whitespace-nowrap rounded-md px-3 py-2 text-left text-sm transition',
              tab === t.id ? 'bg-brand-600 text-white' : 'hover:bg-slate-100 dark:hover:bg-slate-800',
            )}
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
            <Card
              title="Pricing"
              note={`Example: a part costing ${money(10)} sells for ${money(settings.pricing.mode === 'markup' ? 10 * (1 + settings.pricing.markupPct / 100) : 10 / (1 - settings.pricing.marginPct / 100))} before tax.`}
            >
              <PricingForm p={settings.pricing} onChange={(p) => update({ pricing: { ...settings.pricing, ...p } })} />
            </Card>
            <Card title="Defaults and analysis">
              <div className="grid gap-3 md:grid-cols-3">
                <Field label="Default machine">
                  {(id) => (
                    <Select
                      id={id}
                      value={dm?.id ?? ''}
                      onChange={(defaultMachineId) => update({ defaultMachineId })}
                      options={machines.map((m) => ({ value: m.id, label: m.name }))}
                    />
                  )}
                </Field>
                <Field label="Default material">
                  {(id) => (
                    <Select
                      id={id}
                      value={settings.defaultMaterialId}
                      onChange={(defaultMaterialId) => update({ defaultMaterialId })}
                      options={[
                        { value: '', label: 'First compatible' },
                        ...materials.filter((m) => m.technology === dm?.technology).map((m) => ({ value: m.id, label: m.name })),
                      ]}
                    />
                  )}
                </Field>
                <Field label="Default quality">
                  {(id) => (
                    <Select
                      id={id}
                      value={settings.defaultQualityId}
                      onChange={(defaultQualityId) => update({ defaultQualityId })}
                      options={[
                        { value: '', label: 'Standard' },
                        ...qualities.filter((q) => q.technology === dm?.technology).map((q) => ({ value: q.id, label: q.name })),
                      ]}
                    />
                  )}
                </Field>
                <Field label="Overhang angle" hint="Degrees from vertical. Steeper faces get support. Re-analyzes open models.">
                  {(id) => (
                    <NumberInput id={id} value={settings.overhangAngle} min={10} max={89} suffix="°" onChange={(overhangAngle) => update({ overhangAngle })} />
                  )}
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
