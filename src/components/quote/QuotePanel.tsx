import { useState } from 'react';
import { useApp } from '../../store/app';
import { useMoney, useQuoteResult } from '../../hooks/useQuote';
import { makeBackup, quoteToCsv, quoteToJson } from '../../lib/export/data';
import { saveFile } from '../../lib/platform';
import { driveAvailable, uploadFile } from '../../lib/drive/google';
import { db } from '../../lib/db';
import type { Quote } from '../../types';
import { Button, Field, NumberInput, Select, TextArea, TextInput, Toggle } from '../common/ui';

const safeName = (s: string) => s.replace(/[^\w.-]+/g, '_');

export function useQuoteExports() {
  const quote = useApp((s) => s.quote);
  const settings = useApp((s) => s.settings);
  const models = useApp((s) => s.models);
  const toast = useApp((s) => s.toast);
  const persistNow = useApp((s) => s.persistNow);
  const result = useQuoteResult();
  const base = safeName(`${quote.number}${quote.customer.name ? '-' + quote.customer.name : ''}`);

  const pdf = async () => (await import('../../lib/export/pdf')).buildQuotePdf(quote, result, settings, models);
  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    try {
      await persistNow();
      const r = await fn();
      if (ok && r !== false) toast({ kind: 'success', text: ok });
    } catch (e) {
      toast({ kind: 'error', text: e instanceof Error ? e.message : String(e) }, 8000);
    }
  };
  return {
    canExport: result.lines.length > 0,
    exportPdf: () => run(async () => saveFile(await pdf(), `${base}.pdf`)),
    exportCsv: () => run(async () => saveFile(new Blob([quoteToCsv(quote, result)], { type: 'text/csv' }), `${base}.csv`)),
    exportJson: () => run(async () => saveFile(new Blob([JSON.stringify(quoteToJson(quote, result), null, 2)], { type: 'application/json' }), `${base}.json`)),
    saveToDrive: () =>
      run(async () => {
        const link = await uploadFile(`${base}.pdf`, await pdf(), 'application/pdf');
        const [machines, materials, qualities, quotes] = await Promise.all([db.machines.toArray(), db.materials.toArray(), db.qualities.toArray(), db.quotes.toArray()]);
        const backup = makeBackup({ settings, machines, materials, qualities, quotes });
        await uploadFile(`printquote-backup-${new Date().toISOString().slice(0, 10)}.json`, new Blob([JSON.stringify(backup)], { type: 'application/json' }), 'application/json');
        toast({ kind: 'success', text: 'Saved quote PDF and backup to Google Drive.', action: link ? { label: 'Open', run: () => window.open(link, '_blank', 'noopener') } : undefined }, 9000);
        return false;
      }),
  };
}

export function QuotePanel() {
  const quote = useApp((s) => s.quote);
  const update = useApp((s) => s.updateQuote);
  const settings = useApp((s) => s.settings);
  const { totals } = useQuoteResult();
  const money = useMoney();
  const ex = useQuoteExports();
  const [busy, setBusy] = useState(false);
  const cust = (patch: Partial<Quote['customer']>) => update({ customer: { ...quote.customer, ...patch } });
  const wrap = (fn: () => Promise<void>) => async () => {
    setBusy(true);
    await fn();
    setBusy(false);
  };

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3">
        <Field label="Quote number">{(id) => <TextInput id={id} value={quote.number} onChange={(number) => update({ number })} />}</Field>
        <Field label="Status">
          {(id) => (
            <Select
              id={id}
              value={quote.status}
              onChange={(status) => update({ status })}
              options={[
                { value: 'draft', label: 'Draft' },
                { value: 'sent', label: 'Sent' },
                { value: 'accepted', label: 'Accepted' },
                { value: 'declined', label: 'Declined' },
              ]}
            />
          )}
        </Field>
        <Field label="Valid until">{(id) => <TextInput id={id} type="date" value={quote.validUntil} onChange={(validUntil) => update({ validUntil })} />}</Field>
        <Field label="Shipping" hint={quote.shipping === null ? `Default ${money(settings.pricing.shippingPerJob)}` : undefined}>
          {(id) => <NumberInput id={id} value={quote.shipping ?? settings.pricing.shippingPerJob} min={0} onChange={(shipping) => update({ shipping })} />}
        </Field>
      </div>
      <Toggle checked={quote.rush} onChange={(rush) => update({ rush })} label={`Rush order (x${settings.pricing.rushMultiplier})`} />

      <fieldset className="space-y-3">
        <legend className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Customer</legend>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Name">{(id) => <TextInput id={id} value={quote.customer.name} onChange={(name) => cust({ name })} />}</Field>
          <Field label="Company">{(id) => <TextInput id={id} value={quote.customer.company} onChange={(company) => cust({ company })} />}</Field>
          <Field label="Email">{(id) => <TextInput id={id} type="email" value={quote.customer.email} onChange={(email) => cust({ email })} />}</Field>
          <Field label="Phone">{(id) => <TextInput id={id} type="tel" value={quote.customer.phone} onChange={(phone) => cust({ phone })} />}</Field>
        </div>
        <Field label="Address">{(id) => <TextArea id={id} rows={2} value={quote.customer.address} onChange={(address) => cust({ address })} />}</Field>
      </fieldset>

      <Field label="Notes to customer">{(id) => <TextArea id={id} rows={2} value={quote.notes} onChange={(notes) => update({ notes })} />}</Field>
      <Field label="Terms">{(id) => <TextArea id={id} rows={4} value={quote.terms} onChange={(terms) => update({ terms })} />}</Field>

      <div className="rounded-lg bg-slate-50 p-3 text-sm dark:bg-slate-800/50">
        <TotalsTable />
      </div>

      <div className="grid grid-cols-2 gap-2">
        <Button variant="primary" icon="download" disabled={!ex.canExport || busy} onClick={wrap(ex.exportPdf)}>
          PDF
        </Button>
        <Button icon="download" disabled={!ex.canExport || busy} onClick={wrap(ex.exportCsv)}>
          CSV
        </Button>
        <Button icon="download" disabled={!ex.canExport || busy} onClick={wrap(ex.exportJson)}>
          JSON
        </Button>
        {driveAvailable() && (
          <Button icon="drive" disabled={!ex.canExport || busy} onClick={wrap(ex.saveToDrive)}>
            Save to Drive
          </Button>
        )}
      </div>
      <p className="text-[11px] text-slate-500">Quotes save automatically on this device. Total: {money(totals.total)}.</p>
    </div>
  );
}

export function TotalsTable() {
  const { totals: t } = useQuoteResult();
  const settings = useApp((s) => s.settings);
  const money = useMoney();
  const row = (k: string, v: number, show = true, neg = false) =>
    show && (
      <div className="flex justify-between py-0.5">
        <span className="text-slate-600 dark:text-slate-400">{k}</span>
        <span className="tabular-nums">
          {neg ? '-' : ''}
          {money(v)}
        </span>
      </div>
    );
  return (
    <div>
      {row('Parts', t.lineSubtotal)}
      {row('Quantity discounts (included)', t.discountTotal, t.discountTotal > 0, true)}
      {row('Setup and handling', t.jobSetupPrice + t.packagingPrice, t.jobSetupPrice + t.packagingPrice > 0)}
      {row('Rush', t.rushAdjustment, t.rushAdjustment > 0)}
      {row('Minimum order adjustment', t.minimumAdjustment, t.minimumAdjustment > 0)}
      {row('Shipping', t.shipping, t.shipping > 0)}
      {row(`${settings.pricing.taxLabel || 'Tax'} (${settings.pricing.taxPct}%)`, t.tax, t.tax > 0)}
      <div className="mt-1 flex justify-between border-t border-slate-200 pt-1.5 text-base font-bold dark:border-slate-700">
        <span>Total</span>
        <span className="tabular-nums">{money(t.total)}</span>
      </div>
      <div className="mt-1 flex justify-between text-xs text-slate-500">
        <span>Your cost {money(t.totalCost)}</span>
        <span>
          Margin {money(t.profit)} ({t.marginPct.toFixed(0)}%)
        </span>
      </div>
    </div>
  );
}
