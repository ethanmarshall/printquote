import { useMemo, useState } from 'react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useApp } from '../../store/app';
import { useMoney, useProfiles } from '../../hooks/useQuote';
import { computeLine, type LineResult } from '../../lib/pricing/quote';
import { formatHours } from '../../lib/geometry/estimate';
import { Button, Field, NumberInput, Select } from '../common/ui';

function Delta({ now, base, fmt, invert }: { now: number; base: number; fmt: (v: number) => string; invert?: boolean }) {
  const d = now - base;
  if (Math.abs(d) < 1e-9) return <span className="text-slate-400">no change</span>;
  const good = invert ? d > 0 : d < 0;
  return (
    <span className={good ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}>
      {d > 0 ? '+' : '-'}
      {fmt(Math.abs(d))} ({base ? `${d > 0 ? '+' : ''}${((d / base) * 100).toFixed(0)}%` : 'new'})
    </span>
  );
}

/** Live sandbox: change infill, layer height, material and quantity and see the price move. */
export function WhatIf({ lr }: { lr: LineResult }) {
  const settings = useApp((s) => s.settings);
  const update = useApp((s) => s.updateLine);
  const profiles = useProfiles();
  const money = useMoney();
  const tech = lr.machine?.technology ?? 'FDM';
  const init = () => ({
    infill: lr.line.infillPct ?? lr.quality?.infillPct ?? 15,
    layer: lr.line.layerHeight ?? lr.quality?.layerHeight ?? 0.2,
    materialId: lr.line.materialId,
    qty: lr.line.quantity,
  });
  // The parent keys this component by line id, so state resets when another part is selected.
  const [w, setW] = useState(init);

  const sim = useMemo(
    () =>
      computeLine(
        { ...lr.line, infillPct: tech === 'FDM' ? w.infill : lr.line.infillPct, layerHeight: w.layer, materialId: w.materialId, quantity: w.qty, slicer: null },
        settings,
        profiles,
      ),
    [lr.line, w, settings, profiles, tech],
  );

  const curve = useMemo(() => {
    const qs = [1, 2, 5, 10, 15, 20, 25, 30, 40, 50, 75, 100, 150, 200];
    return qs.map((q) => {
      const r = computeLine(
        { ...lr.line, infillPct: tech === 'FDM' ? w.infill : lr.line.infillPct, layerHeight: w.layer, materialId: w.materialId, quantity: q, slicer: null },
        settings,
        profiles,
      );
      return { qty: q, unit: r.cost ? Math.round(r.cost.unitPrice * 100) / 100 : 0 };
    });
  }, [lr.line, w.infill, w.layer, w.materialId, settings, profiles, tech]);

  if (!lr.cost || !lr.estimate || !sim.cost || !sim.estimate) return <p className="text-sm text-slate-500">Waiting for analysis.</p>;
  const base = lr.cost;
  const be = lr.estimate;
  const minLayer = tech === 'FDM' ? 0.05 : tech === 'SLA' ? 0.01 : 0.06;
  const maxLayer = tech === 'FDM' ? 0.4 : tech === 'SLA' ? 0.15 : 0.2;

  return (
    <div className="space-y-4">
      {tech === 'FDM' && (
        <Field label={`Infill: ${w.infill}%`}>
          {(id) => (
            <input
              id={id}
              type="range"
              min={0}
              max={100}
              step={5}
              value={w.infill}
              onChange={(e) => setW({ ...w, infill: +e.target.value })}
              className="w-full accent-brand-600"
            />
          )}
        </Field>
      )}
      <Field label={`Layer height: ${w.layer.toFixed(3)} mm`}>
        {(id) => (
          <input
            id={id}
            type="range"
            min={minLayer}
            max={maxLayer}
            step={tech === 'SLA' ? 0.005 : 0.01}
            value={w.layer}
            onChange={(e) => setW({ ...w, layer: +e.target.value })}
            className="w-full accent-brand-600"
          />
        )}
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Material">
          {(id) => (
            <Select
              id={id}
              value={w.materialId}
              onChange={(materialId) => setW({ ...w, materialId })}
              options={profiles.materials.filter((m) => m.technology === tech).map((m) => ({ value: m.id, label: m.name }))}
            />
          )}
        </Field>
        <Field label="Quantity">
          {(id) => <NumberInput id={id} value={w.qty} min={1} step={1} onChange={(qty) => setW({ ...w, qty: Math.max(1, Math.round(qty)) })} />}
        </Field>
      </div>

      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-[11px] uppercase tracking-wide text-slate-500">
            <th className="pb-1 font-medium" />
            <th className="pb-1 text-right font-medium">Scenario</th>
            <th className="pb-1 text-right font-medium">Change</th>
          </tr>
        </thead>
        <tbody className="tabular-nums">
          <tr>
            <td className="py-1">Unit price</td>
            <td className="text-right font-semibold">{money(sim.cost.unitPrice)}</td>
            <td className="text-right text-xs">
              <Delta now={sim.cost.unitPrice} base={base.unitPrice} fmt={money} />
            </td>
          </tr>
          <tr>
            <td className="py-1">Line total</td>
            <td className="text-right font-semibold">{money(sim.cost.price)}</td>
            <td className="text-right text-xs">
              <Delta now={sim.cost.price} base={base.price} fmt={money} />
            </td>
          </tr>
          <tr>
            <td className="py-1">Time per part</td>
            <td className="text-right">{formatHours(sim.estimate.timeHours)}</td>
            <td className="text-right text-xs">
              <Delta now={sim.estimate.timeHours} base={be.timeHours} fmt={formatHours} />
            </td>
          </tr>
          <tr>
            <td className="py-1">Material per part</td>
            <td className="text-right">{sim.estimate.materialGrams.toFixed(1)} g</td>
            <td className="text-right text-xs">
              <Delta now={sim.estimate.materialGrams} base={be.materialGrams} fmt={(v) => `${v.toFixed(1)} g`} />
            </td>
          </tr>
          <tr>
            <td className="py-1">Margin</td>
            <td className="text-right">{money(sim.cost.price - sim.cost.cost)}</td>
            <td className="text-right text-xs">
              <Delta now={sim.cost.price - sim.cost.cost} base={base.price - base.cost} fmt={money} invert />
            </td>
          </tr>
        </tbody>
      </table>

      <div className="flex gap-2">
        <Button
          variant="primary"
          icon="check"
          onClick={() =>
            update(lr.line.id, { infillPct: tech === 'FDM' ? w.infill : lr.line.infillPct, layerHeight: w.layer, materialId: w.materialId, quantity: w.qty })
          }
        >
          Apply to part
        </Button>
        <Button variant="ghost" onClick={() => setW(init())}>
          Reset
        </Button>
      </div>

      <div>
        <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Unit price by quantity</h4>
        <div className="h-40">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={curve} margin={{ top: 5, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="currentColor" strokeOpacity={0.12} />
              <XAxis dataKey="qty" tick={{ fontSize: 10 }} scale="log" domain={[1, 200]} type="number" ticks={[1, 5, 10, 25, 50, 100, 200]} />
              <YAxis tick={{ fontSize: 10 }} width={48} tickFormatter={(v) => money(v).replace(/\.00$/, '')} />
              <Tooltip formatter={(v) => money(Number(v))} labelFormatter={(q) => `Qty ${q}`} contentStyle={{ fontSize: 12, borderRadius: 8 }} />
              <Line type="stepAfter" dataKey="unit" stroke="#0d9488" strokeWidth={2} dot={{ r: 2 }} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
        <p className="text-[11px] text-slate-500">Steps come from quantity tiers and from setup spread over more parts.</p>
      </div>
    </div>
  );
}
