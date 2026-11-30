import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useState } from 'react';
import { db } from '../../lib/db';
import { confirmAction } from '../../lib/platform';
import { formatMoney } from '../../lib/pricing/engine';
import { useApp } from '../../store/app';
import type { Quote } from '../../types';
import { Badge, Button, Select } from '../common/ui';
import { Icon } from '../common/Icon';

const TONE: Record<Quote['status'], 'slate' | 'blue' | 'green' | 'red'> = { draft: 'slate', sent: 'blue', accepted: 'green', declined: 'red' };

export function QuoteHistory() {
  const quotes = useLiveQuery(() => db.quotes.orderBy('updatedAt').reverse().toArray(), []);
  const load = useApp((s) => s.loadQuote);
  const dup = useApp((s) => s.duplicateQuote);
  const del = useApp((s) => s.deleteQuote);
  const newQuote = useApp((s) => s.newQuote);
  const locale = useApp((s) => s.settings.pricing.locale);
  const currentId = useApp((s) => s.quote.id);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<'all' | Quote['status']>('all');

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (quotes ?? []).filter((x) => {
      if (status !== 'all' && x.status !== status) return false;
      if (!needle) return true;
      const hay = [x.number, x.customer.name, x.customer.company, x.customer.email, x.notes, ...x.lines.map((l) => l.name)].join(' ').toLowerCase();
      return hay.includes(needle);
    });
  }, [quotes, q, status]);

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-xl font-bold">Quotes</h1>
        <div className="relative">
          <Icon name="search" className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
          <input
            className="input w-64 pl-8"
            placeholder="Search number, customer, part..."
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label="Search quotes"
          />
        </div>
        <Select
          aria-label="Filter by status"
          className="w-36"
          value={status}
          onChange={setStatus}
          options={[
            { value: 'all', label: 'All statuses' },
            { value: 'draft', label: 'Draft' },
            { value: 'sent', label: 'Sent' },
            { value: 'accepted', label: 'Accepted' },
            { value: 'declined', label: 'Declined' },
          ]}
        />
        <Button variant="primary" icon="plus" onClick={newQuote}>
          New quote
        </Button>
      </div>
      <div className="card overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500 dark:border-slate-800">
            <tr>
              <th className="px-4 py-2 font-medium">Quote</th>
              <th className="px-4 py-2 font-medium">Customer</th>
              <th className="px-4 py-2 font-medium">Parts</th>
              <th className="px-4 py-2 font-medium">Updated</th>
              <th className="px-4 py-2 font-medium">Status</th>
              <th className="px-4 py-2 text-right font-medium">Total</th>
              <th className="px-4 py-2" />
            </tr>
          </thead>
          <tbody>
            {filtered.map((x) => (
              <tr key={x.id} className="border-b border-slate-100 last:border-0 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/40">
                <td className="px-4 py-2 font-medium">
                  <button type="button" className="hover:underline" onClick={() => load(x.id)}>
                    {x.number}
                  </button>
                  {x.id === currentId && <span className="ml-2 text-xs text-brand-600">open</span>}
                </td>
                <td className="px-4 py-2">{[x.customer.name, x.customer.company].filter(Boolean).join(', ') || <span className="text-slate-400">-</span>}</td>
                <td
                  className="max-w-[220px] truncate px-4 py-2 text-slate-600 dark:text-slate-400"
                  title={x.lines.map((l) => `${l.quantity} x ${l.name}`).join(', ')}
                >
                  {x.lines.length ? x.lines.map((l) => `${l.quantity}x ${l.name}`).join(', ') : '-'}
                </td>
                <td className="px-4 py-2 text-slate-600 dark:text-slate-400">{new Date(x.updatedAt).toLocaleDateString(locale)}</td>
                <td className="px-4 py-2">
                  <Badge tone={TONE[x.status]}>{x.status}</Badge>
                </td>
                <td className="px-4 py-2 text-right tabular-nums">{formatMoney(x.totalSnapshot, x.currency, locale)}</td>
                <td className="px-4 py-2">
                  <div className="flex justify-end gap-1">
                    <Button size="sm" variant="ghost" onClick={() => load(x.id)}>
                      Open
                    </Button>
                    <Button size="sm" variant="ghost" icon="copy" onClick={() => dup(x.id)} aria-label={`Duplicate ${x.number}`} />
                    <Button
                      size="sm"
                      variant="ghost"
                      icon="trash"
                      aria-label={`Delete ${x.number}`}
                      onClick={async () => {
                        if (await confirmAction(`Delete quote ${x.number}? This cannot be undone.`)) await del(x.id);
                      }}
                    />
                  </div>
                </td>
              </tr>
            ))}
            {!filtered.length && (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                  {quotes?.length ? 'No quotes match.' : 'No saved quotes yet. Quotes save automatically as you work.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
