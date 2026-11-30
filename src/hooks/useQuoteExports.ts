import { useApp } from '../store/app';
import { useQuoteResult } from './useQuote';
import { makeBackup, quoteToCsv, quoteToJson } from '../lib/export/data';
import { saveFile } from '../lib/platform';
import { uploadFile } from '../lib/drive/google';
import { db } from '../lib/db';

const safeName = (s: string) => s.replace(/[^\w.-]+/g, '_');

export function useQuoteExports() {
  const quote = useApp((s) => s.quote);
  const settings = useApp((s) => s.settings);
  const models = useApp((s) => s.models);
  const toast = useApp((s) => s.toast);
  const persistNow = useApp((s) => s.persistNow);
  const result = useQuoteResult();
  const base = safeName(`${quote.number}${quote.customer.name ? '-' + quote.customer.name : ''}`);

  const pdf = async () => (await import('../lib/export/pdf')).buildQuotePdf(quote, result, settings, models);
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
        const [machines, materials, qualities, quotes] = await Promise.all([
          db.machines.toArray(),
          db.materials.toArray(),
          db.qualities.toArray(),
          db.quotes.toArray(),
        ]);
        const backup = makeBackup({ settings, machines, materials, qualities, quotes });
        await uploadFile(
          `printquote-backup-${new Date().toISOString().slice(0, 10)}.json`,
          new Blob([JSON.stringify(backup)], { type: 'application/json' }),
          'application/json',
        );
        toast(
          {
            kind: 'success',
            text: 'Saved quote PDF and backup to Google Drive.',
            action: link ? { label: 'Open', run: () => window.open(link, '_blank', 'noopener') } : undefined,
          },
          9000,
        );
        return false;
      }),
  };
}
