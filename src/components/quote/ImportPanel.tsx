import { useRef, useState } from 'react';
import { useApp, type ImportItem } from '../../store/app';
import { ACCEPTED_EXTENSIONS } from '../../lib/geometry/parsers/types';
import { downloadFile, driveAvailable, pickModelFiles } from '../../lib/drive/google';
import { Button, cx } from '../common/ui';
import { Icon } from '../common/Icon';

export async function filesToItems(files: FileList | File[]): Promise<ImportItem[]> {
  return Promise.all([...files].map(async (f) => ({ name: f.name, buffer: await f.arrayBuffer() })));
}

export function ImportPanel({ compact }: { compact?: boolean }) {
  const importFiles = useApp((s) => s.importFiles);
  const toast = useApp((s) => s.toast);
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [driveBusy, setDriveBusy] = useState(false);

  const fromDrive = async () => {
    setDriveBusy(true);
    try {
      const picked = await pickModelFiles();
      if (!picked.length) return;
      const ok = picked.filter((p) => ACCEPTED_EXTENSIONS.some((e) => p.name.toLowerCase().endsWith(e)));
      if (ok.length < picked.length) toast({ kind: 'error', text: `${picked.length - ok.length} file(s) skipped: not STL, 3MF, OBJ or STEP.` });
      toast({ kind: 'info', text: `Downloading ${ok.length} file(s) from Drive...` }, 2500);
      const items = await Promise.all(ok.map(async (p) => ({ name: p.name, buffer: await downloadFile(p.id) })));
      await importFiles(items);
    } catch (e) {
      toast({ kind: 'error', text: e instanceof Error ? e.message : String(e) }, 8000);
    } finally {
      setDriveBusy(false);
    }
  };

  return (
    <div
      className={cx(
        'rounded-xl border-2 border-dashed p-4 text-center transition',
        over ? 'border-brand-500 bg-brand-50 dark:bg-brand-700/10' : 'border-slate-300 dark:border-slate-700',
      )}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      // The drop itself is handled by the window-level listener in Workspace.
      onDrop={() => setOver(false)}
    >
      {!compact && (
        <>
          <Icon name="upload" className="mx-auto mb-1 h-6 w-6 text-slate-400" />
          <p className="text-sm font-medium">Drop models here</p>
          <p className="mb-3 text-xs text-slate-500">STL, 3MF, OBJ, STEP. Several at once is fine.</p>
        </>
      )}
      <div className="flex flex-wrap justify-center gap-2">
        <Button variant="primary" icon="file" onClick={() => input.current?.click()}>
          Browse files
        </Button>
        {driveAvailable() && (
          <Button icon="drive" onClick={fromDrive} disabled={driveBusy}>
            {driveBusy ? 'Opening Drive...' : 'Google Drive'}
          </Button>
        )}
      </div>
      <input
        ref={input}
        type="file"
        multiple
        accept={ACCEPTED_EXTENSIONS.join(',')}
        className="hidden"
        onChange={async (e) => {
          if (e.target.files?.length) await importFiles(await filesToItems(e.target.files));
          e.target.value = '';
        }}
      />
    </div>
  );
}
