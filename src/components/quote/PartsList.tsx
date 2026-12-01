import { useApp } from '../../store/app';
import { useMoney, useQuoteResult } from '../../hooks/useQuote';
import { Icon } from '../common/Icon';
import { Badge, NumberInput, Progress } from '../common/ui';
import { cx } from '../common/cx';
import { formatHours } from '../../lib/geometry/estimate';

export function PartsList() {
  const result = useQuoteResult();
  const models = useApp((s) => s.models);
  const runtime = useApp((s) => s.runtime);
  const selected = useApp((s) => s.selectedLineId);
  const select = useApp((s) => s.selectLine);
  const slicing = useApp((s) => s.slicing);
  const update = useApp((s) => s.updateLine);
  const remove = useApp((s) => s.removeLine);
  const duplicate = useApp((s) => s.duplicateLine);
  const money = useMoney();

  if (!result.lines.length) return <p className="px-1 py-6 text-center text-sm text-slate-500">No parts yet.</p>;

  return (
    <ul className="space-y-2" aria-label="Parts in this quote">
      {result.lines.map((lr) => {
        const l = lr.line;
        const rt = runtime[l.modelId];
        const thumb = models[l.modelId]?.thumbnail;
        const issues = l.analysis?.validation.issues.length ?? 0;
        const active = selected === l.id;
        return (
          <li key={l.id}>
            <div
              className={cx(
                'group flex gap-3 rounded-lg border p-2 transition',
                active
                  ? 'border-brand-500 bg-brand-50/60 dark:bg-brand-700/10'
                  : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900',
              )}
            >
              <button
                type="button"
                onClick={() => select(l.id)}
                className="h-14 w-14 shrink-0 overflow-hidden rounded-md bg-slate-100 dark:bg-slate-800"
                aria-label={`Select ${l.name}`}
              >
                {thumb ? <img src={thumb} alt="" className="h-full w-full object-contain" /> : <Icon name="cube" className="m-auto h-6 w-6 text-slate-400" />}
              </button>
              <div className="min-w-0 flex-1">
                <button type="button" onClick={() => select(l.id)} className="block w-full truncate text-left text-sm font-medium" title={l.name}>
                  {l.name}
                </button>
                {rt && rt.status !== 'ready' && rt.status !== 'error' ? (
                  <Progress value={rt.progress} label={rt.label} />
                ) : rt?.status === 'error' ? (
                  <p className="truncate text-xs text-red-600" title={rt.error}>
                    {rt.error}
                  </p>
                ) : (
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                    {lr.material && <span>{lr.material.name}</span>}
                    {lr.estimate && <span>{formatHours(lr.estimate.timeHours)}/part</span>}
                    {slicing[l.id]?.status === 'running' || slicing[l.id]?.status === 'queued' ? (
                      <Badge tone="slate">slicing...</Badge>
                    ) : slicing[l.id]?.status === 'error' ? (
                      <Badge tone="amber">slicer failed</Badge>
                    ) : (
                      lr.estimate?.source === 'slicer' && <Badge tone="blue">sliced</Badge>
                    )}
                    {issues > 0 && (
                      <Badge tone="amber">
                        {issues} issue{issues > 1 ? 's' : ''}
                      </Badge>
                    )}
                    {lr.warnings.some((w) => w.includes('exceeds')) && <Badge tone="red">too big</Badge>}
                  </div>
                )}
                <div className="mt-1 flex items-center gap-2">
                  <label className="flex items-center gap-1 text-xs text-slate-500">
                    Qty
                    <NumberInput
                      value={l.quantity}
                      min={1}
                      step={1}
                      className="w-16"
                      inputClassName="h-6 px-1.5 py-0 text-xs"
                      onChange={(quantity) => update(l.id, { quantity })}
                      aria-label={`Quantity for ${l.name}`}
                    />
                  </label>
                  <span className="ml-auto text-sm font-semibold tabular-nums">{lr.cost ? money(lr.cost.price) : '-'}</span>
                </div>
              </div>
              <div className="flex flex-col gap-1 opacity-60 group-hover:opacity-100">
                <button
                  type="button"
                  className="rounded p-1 hover:bg-slate-100 dark:hover:bg-slate-800"
                  onClick={() => duplicate(l.id)}
                  title="Duplicate line"
                  aria-label={`Duplicate ${l.name}`}
                >
                  <Icon name="copy" className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  className="rounded p-1 text-red-600 hover:bg-red-50 dark:hover:bg-red-950"
                  onClick={() => remove(l.id)}
                  title="Remove line"
                  aria-label={`Remove ${l.name}`}
                >
                  <Icon name="trash" className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
