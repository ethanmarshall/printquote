import { lazy, Suspense, useEffect, useState } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { handoffId, takeHandoff } from './lib/handoff';
import { useApp, type View } from './store/app';
import { Workspace } from './components/quote/Workspace';
import { SetupWizard } from './components/wizard/SetupWizard';
import { Toasts } from './components/common/Toasts';
import { Icon } from './components/common/Icon';
import { cx } from './components/common/cx';
import { isTauri } from './lib/platform';

const QuoteHistory = lazy(() => import('./components/history/QuoteHistory').then((m) => ({ default: m.QuoteHistory })));
const SettingsView = lazy(() => import('./components/settings/SettingsView').then((m) => ({ default: m.SettingsView })));

function useDarkMode() {
  const theme = useApp((s) => s.settings.theme);
  const [systemDark, setSystemDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches);
  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const fn = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener('change', fn);
    return () => mq.removeEventListener('change', fn);
  }, []);
  const dark = theme === 'dark' || (theme === 'system' && systemDark);
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    try {
      localStorage.setItem('pq-theme', theme);
    } catch {
      /* private mode */
    }
  }, [dark, theme]);
  return dark;
}

function PwaUpdater() {
  const toast = useApp((s) => s.toast);
  const {
    needRefresh: [needRefresh],
    offlineReady: [offlineReady],
    updateServiceWorker,
  } = useRegisterSW({ immediate: !isTauri() });
  useEffect(() => {
    if (!needRefresh) return;
    // Inside a host site, people expect a page load to show the latest version, so an update
    // found while the page is still starting applies right away. Later ones still ask first.
    if (HOME_URL && performance.now() < AUTO_UPDATE_WINDOW_MS) {
      void updateServiceWorker(true);
      return;
    }
    toast({ kind: 'info', text: 'A new version is available.', action: { label: 'Reload', run: () => void updateServiceWorker(true) } }, 0);
  }, [needRefresh, toast, updateServiceWorker]);
  useEffect(() => {
    if (offlineReady) toast({ kind: 'success', text: 'Ready to work offline.' });
  }, [offlineReady, toast]);
  return null;
}

// When PrintQuote is served inside another site (EncloSURE), a link back to it in the header.
const HOME_URL = (import.meta.env.VITE_HOME_URL as string | undefined) ?? '';
const HOME_LABEL = (import.meta.env.VITE_HOME_LABEL as string | undefined) || 'Home';
// How long after page load a found update is applied without asking (host-site builds only).
const AUTO_UPDATE_WINDOW_MS = 20_000;

const NAV: { id: View; label: string; icon: string }[] = [
  { id: 'quote', label: 'Quote', icon: 'cube' },
  { id: 'history', label: 'Quotes', icon: 'list' },
  { id: 'settings', label: 'Settings', icon: 'settings' },
];

export default function App() {
  const ready = useApp((s) => s.ready);
  const init = useApp((s) => s.init);
  const view = useApp((s) => s.view);
  const setView = useApp((s) => s.setView);
  const onboarded = useApp((s) => s.settings.onboarded);
  const theme = useApp((s) => s.settings.theme);
  const updateSettings = useApp((s) => s.updateSettings);
  const company = useApp((s) => s.settings.company);
  const importFiles = useApp((s) => s.importFiles);
  const toast = useApp((s) => s.toast);
  const persistNow = useApp((s) => s.persistNow);
  const dark = useDarkMode();

  useEffect(() => {
    void init();
  }, [init]);

  // Installed PWA: open .stl/.3mf/.obj/.step files from the OS straight into the quote.
  useEffect(() => {
    if (!ready) return;
    const lq = (window as unknown as { launchQueue?: { setConsumer: (fn: (p: { files: FileSystemFileHandle[] }) => void) => void } }).launchQueue;
    lq?.setConsumer(async (params) => {
      if (!params.files?.length) return;
      const items = await Promise.all(
        params.files.map(async (h) => {
          const f = await h.getFile();
          return { name: f.name, buffer: await f.arrayBuffer() };
        }),
      );
      setView('quote');
      await importFiles(items);
    });
  }, [ready, importFiles, setView]);

  // Files sent over from the hosting site (EncloSURE's "Price it in Print quote"): #handoff=<id>.
  useEffect(() => {
    if (!ready) return;
    const id = handoffId(window.location.hash);
    if (!id) return;
    history.replaceState(null, '', window.location.pathname + window.location.search);
    void (async () => {
      try {
        const items = await takeHandoff(id);
        if (!items.length) {
          toast({ kind: 'error', text: 'The part sent from the other page had expired or was already added. Send it again.' });
          return;
        }
        setView('quote');
        await importFiles(items);
      } catch {
        toast({ kind: 'error', text: "Couldn't read the part sent from the other page. Send it again, or download it and drop it here." });
      }
    })();
  }, [ready, importFiles, setView, toast]);

  useEffect(() => {
    const flush = () => void persistNow();
    window.addEventListener('pagehide', flush);
    return () => window.removeEventListener('pagehide', flush);
  }, [persistNow]);

  const nextTheme = theme === 'system' ? 'light' : theme === 'light' ? 'dark' : 'system';

  if (!ready) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-slate-500">
        <Icon name="cube" className="mr-2 h-5 w-5 animate-pulse" /> Loading PrintQuote...
      </div>
    );
  }

  return (
    <div className="flex min-h-full flex-col">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2"
      >
        Skip to content
      </a>
      <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-slate-200 bg-white/90 px-3 backdrop-blur sm:px-4 dark:border-slate-800 dark:bg-slate-950/90">
        {HOME_URL && (
          <a
            href={HOME_URL}
            className="flex items-center gap-1 rounded-md px-2 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
            title={`Back to ${HOME_LABEL}`}
          >
            <Icon name="back" />
            {HOME_LABEL}
          </a>
        )}
        {HOME_URL && <span className="h-6 w-px bg-slate-200 dark:bg-slate-800" aria-hidden />}
        <div className="flex items-center gap-2 font-bold">
          {company.logoDataUrl ? (
            <img src={company.logoDataUrl} alt="" className="h-7 max-w-[80px] object-contain" />
          ) : (
            <span className="flex h-7 w-7 items-center justify-center rounded-md text-white" style={{ background: company.brandColor }}>
              <Icon name="cube" className="h-4 w-4" />
            </span>
          )}
          <span className="hidden sm:inline">PrintQuote</span>
        </div>
        <nav className="ml-2 flex gap-1" aria-label="Main">
          {NAV.map((n) => (
            <button
              key={n.id}
              type="button"
              onClick={() => setView(n.id)}
              aria-current={view === n.id ? 'page' : undefined}
              className={cx(
                'flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm font-medium transition',
                view === n.id
                  ? 'bg-slate-100 text-slate-900 dark:bg-slate-800 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white',
              )}
            >
              <Icon name={n.icon} />
              <span className="hidden sm:inline">{n.label}</span>
            </button>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            onClick={() => void updateSettings({ theme: nextTheme })}
            className="rounded-md p-2 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
            title={`Theme: ${theme} (click for ${nextTheme})`}
            aria-label={`Theme: ${theme}. Switch to ${nextTheme}`}
          >
            <Icon name={theme === 'system' ? 'monitor' : theme === 'dark' ? 'moon' : 'sun'} />
          </button>
        </div>
      </header>
      <main id="main" className="flex-1">
        {view === 'quote' && <Workspace dark={dark} />}
        <Suspense fallback={<div className="p-8 text-sm text-slate-500">Loading...</div>}>
          {view === 'history' && <QuoteHistory />}
          {view === 'settings' && <SettingsView />}
        </Suspense>
      </main>
      {!onboarded && <SetupWizard />}
      <Toasts />
      <PwaUpdater />
    </div>
  );
}
