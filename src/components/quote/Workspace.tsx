import { useEffect, useState } from 'react';
import { useApp } from '../../store/app';
import { useMoney, useQuoteResult } from '../../hooks/useQuote';
import { fitsBuildVolume } from '../../lib/pricing/quote';
import { Viewer } from '../viewer/Viewer';
import { ImportPanel } from './ImportPanel';
import { filesToItems } from '../../lib/files';
import { PartsList } from './PartsList';
import { LineEditor } from './LineEditor';
import { CostBreakdown } from './CostBreakdown';
import { WhatIf } from './WhatIf';
import { QuotePanel, TotalsTable } from './QuotePanel';
import { useQuoteExports } from '../../hooks/useQuoteExports';
import { Button, Tabs } from '../common/ui';
import { Icon } from '../common/Icon';

type Tab = 'part' | 'cost' | 'whatif' | 'quote';

export function Workspace({ dark }: { dark: boolean }) {
  const result = useQuoteResult();
  const selectedId = useApp((s) => s.selectedLineId);
  const runtime = useApp((s) => s.runtime);
  const quote = useApp((s) => s.quote);
  const importFiles = useApp((s) => s.importFiles);
  const rotate = useApp((s) => s.rotateModel);
  const layFlat = useApp((s) => s.layFlat);
  const autoOrient = useApp((s) => s.autoOrient);
  const reset = useApp((s) => s.resetOrientation);
  const newQuote = useApp((s) => s.newQuote);
  const machines = useApp((s) => s.machines);
  const money = useMoney();
  const ex = useQuoteExports();
  const [tab, setTab] = useState<Tab>('part');
  const [dragging, setDragging] = useState(false);

  const lr = result.lines.find((l) => l.line.id === selectedId) ?? result.lines[0] ?? null;
  const rt = lr ? runtime[lr.line.modelId] : undefined;
  const machine = lr?.machine ?? machines[0];
  const bv = machine?.buildVolume ?? { x: 256, y: 256, z: 256 };
  const exceeds = !!(lr?.line.analysis && !fitsBuildVolume(lr.line.analysis.bbox.size, bv));
  const busy = rt?.status === 'analyzing' || rt?.status === 'parsing';

  // Window-wide drop target, so files can be dropped anywhere on the workspace.
  useEffect(() => {
    let depth = 0;
    const enter = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files')) return;
      depth++;
      setDragging(true);
    };
    const leave = () => {
      depth = Math.max(0, depth - 1);
      if (!depth) setDragging(false);
    };
    const over = (e: DragEvent) => e.preventDefault();
    const drop = async (e: DragEvent) => {
      e.preventDefault();
      depth = 0;
      setDragging(false);
      if (e.dataTransfer?.files.length) await importFiles(await filesToItems(e.dataTransfer.files));
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
    };
  }, [importFiles]);

  const tb = 'rounded-md p-1.5 text-slate-600 transition hover:bg-slate-200 disabled:opacity-40 dark:text-slate-300 dark:hover:bg-slate-700';
  const modelId = lr?.line.modelId;
  const toolbar = modelId && (
    <>
      <span className="mx-0.5 h-5 w-px bg-slate-300 dark:bg-slate-700" />
      {(['x', 'y', 'z'] as const).map((ax) => (
        <button key={ax} type="button" className={tb} disabled={busy} onClick={() => rotate(modelId, ax, 90)} title={`Rotate 90° around ${ax.toUpperCase()}`}>
          <span className="flex items-center text-[11px] font-semibold">
            <Icon name="rotate" className="h-3.5 w-3.5" />
            {ax.toUpperCase()}
          </span>
        </button>
      ))}
      <button type="button" className={tb} disabled={busy} onClick={() => layFlat(modelId)} title="Lay flat on largest face">
        <Icon name="flat" />
      </button>
      <button type="button" className={tb} disabled={busy} onClick={() => autoOrient(modelId, bv)} title="Auto-orient for least support">
        <Icon name="wand" />
      </button>
      <button type="button" className={tb} disabled={busy} onClick={() => reset(modelId)} title="Reset orientation">
        <Icon name="refresh" />
      </button>
    </>
  );

  return (
    <div className="mx-auto grid max-w-[1800px] grid-cols-[minmax(0,1fr)] gap-4 p-3 sm:p-4 lg:h-[calc(100vh-57px)] lg:grid-cols-[300px_minmax(0,1fr)_420px] lg:overflow-hidden">
      {dragging && (
        <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-brand-700/20 backdrop-blur-sm">
          <div className="rounded-2xl bg-white px-8 py-6 text-lg font-semibold shadow-xl dark:bg-slate-900">Drop to add to quote {quote.number}</div>
        </div>
      )}

      <aside className="flex min-h-0 min-w-0 flex-col gap-3">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-lg font-bold">{quote.number}</h1>
            <p className="text-xs text-slate-500">{quote.customer.name || 'No customer yet'}</p>
          </div>
          <Button size="sm" icon="plus" onClick={newQuote}>
            New quote
          </Button>
        </div>
        <ImportPanel compact={result.lines.length > 0} />
        <div className="min-h-0 flex-1 overflow-y-auto pr-1">
          <PartsList />
        </div>
        <div className="card p-3 text-sm">
          <TotalsTable />
          <div className="mt-3 flex gap-2">
            <Button variant="primary" className="flex-1" icon="download" disabled={!ex.canExport} onClick={ex.exportPdf}>
              Quote PDF
            </Button>
            <Button onClick={() => setTab('quote')}>Details</Button>
          </div>
        </div>
      </aside>

      <section className="flex h-[55vh] min-h-[320px] min-w-0 flex-col gap-2 lg:h-auto" aria-label="Viewer">
        <Viewer
          modelKey={modelId ?? 'none'}
          positions={rt?.oriented ?? null}
          overhang={rt?.overhang ?? null}
          analysis={lr?.line.analysis ?? null}
          buildVolume={bv}
          exceeds={exceeds}
          dark={dark}
          toolbar={toolbar}
        />
        {busy && rt && (
          <p className="text-center text-xs text-slate-500" aria-live="polite">
            {rt.label ?? 'Working'}... {Math.round(rt.progress * 100)}%
          </p>
        )}
      </section>

      <aside className="card flex min-h-0 min-w-0 flex-col">
        <div className="border-b border-slate-200 p-2 dark:border-slate-800">
          <Tabs
            value={tab}
            onChange={setTab}
            tabs={[
              { id: 'part', label: 'Part', icon: 'cube' },
              { id: 'cost', label: 'Cost', icon: 'chart' },
              { id: 'whatif', label: 'What if', icon: 'bolt' },
              { id: 'quote', label: 'Quote', icon: 'user' },
            ]}
          />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {tab === 'quote' ? (
            <QuotePanel />
          ) : tab === 'cost' ? (
            <CostBreakdown key={lr?.line.id ?? 'q'} lr={lr} result={result} />
          ) : !lr ? (
            <div className="py-10 text-center text-sm text-slate-500">
              <Icon name="cube" className="mx-auto mb-2 h-8 w-8 opacity-50" />
              Import a model to start pricing.
              <p className="mt-1 text-xs">Subtotal {money(result.totals.subtotal)}</p>
            </div>
          ) : tab === 'part' ? (
            <LineEditor lr={lr} />
          ) : (
            <WhatIf key={lr.line.id} lr={lr} />
          )}
        </div>
      </aside>
    </div>
  );
}
