import { useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useApp } from '../store/app';
import { computeQuote } from '../lib/pricing/quote';
import { formatMoney } from '../lib/pricing/engine';

export function useProfiles() {
  return useApp(useShallow((s) => ({ machines: s.machines, materials: s.materials, qualities: s.qualities })));
}

/** Priced view of the quote being edited. Cheap enough to recompute on every change. */
export function useQuoteResult() {
  const quote = useApp((s) => s.quote);
  const settings = useApp((s) => s.settings);
  const profiles = useProfiles();
  return useMemo(() => computeQuote(quote, settings, profiles), [quote, settings, profiles]);
}

export function useMoney() {
  const currency = useApp((s) => s.settings.pricing.currency);
  const locale = useApp((s) => s.settings.pricing.locale);
  return useMemo(() => (v: number) => formatMoney(v, currency, locale), [currency, locale]);
}
