import { useState } from 'react';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { CATEGORY_LABELS, type CostCategories } from '../../lib/pricing/engine';
import type { LineResult, QuoteResult } from '../../lib/pricing/quote';
import { useMoney } from '../../hooks/useQuote';
import { Tabs } from '../common/ui';

export const CHART_COLORS: Record<string, string> = {
  material: '#0d9488',
  machine: '#2563eb',
  electricity: '#eab308',
  consumables: '#a855f7',
  processing: '#06b6d4',
  labor: '#f97316',
  setup: '#64748b',
  failure: '#ef4444',
  extras: '#84cc16',
  jobSetup: '#475569',
  packaging: '#a16207',
  profit: '#16a34a',
};

type Row = { key: string; label: string; value: number };

function rowsFromCategories(c: CostCategories & Partial<{ jobSetup: number; packaging: number }>): Row[] {
  const rows: Row[] = (Object.keys(CATEGORY_LABELS) as (keyof CostCategories)[]).map((k) => ({ key: k, label: CATEGORY_LABELS[k], value: c[k] }));
  if (c.jobSetup !== undefined) rows.push({ key: 'jobSetup', label: 'Job setup', value: c.jobSetup });
  if (c.packaging !== undefined) rows.push({ key: 'packaging', label: 'Packaging', value: c.packaging });
  return rows.filter((r) => r.value > 0.00001);
}

export function BreakdownChart({ rows, price }: { rows: Row[]; price: number }) {
  const money = useMoney();
  const cost = rows.reduce((a, r) => a + r.value, 0);
  const profit = price - cost;
  const data = [...rows, ...(profit > 0 ? [{ key: 'profit', label: 'Profit', value: profit }] : [])];
  return (
    <div className="grid items-center gap-4 sm:grid-cols-[180px_1fr] lg:grid-cols-1 xl:grid-cols-[180px_1fr]">
      <div className="relative mx-auto h-44 w-44">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={data} dataKey="value" nameKey="label" innerRadius="62%" outerRadius="100%" paddingAngle={1} stroke="none" isAnimationActive={false}>
              {data.map((d) => (
                <Cell key={d.key} fill={CHART_COLORS[d.key] ?? '#94a3b8'} />
              ))}
            </Pie>
            <Tooltip formatter={(v) => money(Number(v))} contentStyle={{ fontSize: 12, borderRadius: 8 }} />
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-[10px] uppercase tracking-wide text-slate-500">Price</span>
          <span className="text-base font-bold tabular-nums">{money(price)}</span>
        </div>
      </div>
      <table className="w-full text-xs">
        <tbody>
          {data.map((d) => (
            <tr key={d.key} className="border-b border-slate-100 last:border-0 dark:border-slate-800">
              <td className="py-1">
                <span className="mr-2 inline-block h-2.5 w-2.5 rounded-sm align-middle" style={{ background: CHART_COLORS[d.key] }} />
                {d.label}
              </td>
              <td className="py-1 text-right tabular-nums">{money(d.value)}</td>
              <td className="w-12 py-1 text-right tabular-nums text-slate-500">{price > 0 ? `${((d.value / price) * 100).toFixed(0)}%` : ''}</td>
            </tr>
          ))}
          <tr className="font-semibold">
            <td className="pt-2">Cost</td>
            <td className="pt-2 text-right tabular-nums">{money(cost)}</td>
            <td />
          </tr>
          <tr className="font-semibold">
            <td>Margin</td>
            <td className="text-right tabular-nums">{money(profit)}</td>
            <td className="text-right tabular-nums text-slate-500">{price > 0 ? `${((profit / price) * 100).toFixed(0)}%` : ''}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

export function CostBreakdown({ lr, result }: { lr: LineResult | null; result: QuoteResult }) {
  const [scope, setScope] = useState<'line' | 'quote'>(lr ? 'line' : 'quote');
  const money = useMoney();
  const effective = lr ? scope : 'quote';
  const t = result.totals;
  return (
    <div className="space-y-4">
      {lr && (
        <Tabs
          value={effective}
          onChange={setScope}
          tabs={[
            { id: 'line', label: 'This part (all units)' },
            { id: 'quote', label: 'Whole quote' },
          ]}
        />
      )}
      {effective === 'line' && lr?.cost ? (
        <>
          <BreakdownChart rows={rowsFromCategories(lr.cost.total)} price={lr.cost.price} />
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="rounded-lg bg-slate-50 p-2 dark:bg-slate-800/50">
              Machine rate <b className="float-right tabular-nums">{money(lr.cost.machineRate)}/h</b>
            </div>
            <div className="rounded-lg bg-slate-50 p-2 dark:bg-slate-800/50">
              Builds / plates <b className="float-right tabular-nums">{lr.cost.builds}</b>
            </div>
            <div className="rounded-lg bg-slate-50 p-2 dark:bg-slate-800/50">
              List price <b className="float-right tabular-nums">{money(lr.cost.listPrice)}</b>
            </div>
            <div className="rounded-lg bg-slate-50 p-2 dark:bg-slate-800/50">
              Qty discount <b className="float-right tabular-nums">-{money(lr.cost.discount)}</b>
            </div>
          </div>
        </>
      ) : effective === 'line' ? (
        <p className="text-sm text-slate-500">Waiting for analysis.</p>
      ) : (
        <BreakdownChart rows={rowsFromCategories(t.costByCategory)} price={t.subtotal} />
      )}
      {effective === 'quote' && (
        <p className="text-[11px] text-slate-500">
          Price shown is the subtotal before shipping and tax, including rush and minimum order adjustments.
        </p>
      )}
    </div>
  );
}
