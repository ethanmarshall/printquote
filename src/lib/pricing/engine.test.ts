import { describe, expect, it } from 'vitest';
import {
  applyMarkup,
  failureBuffer,
  machineHourlyRate,
  materialPricePerGram,
  priceLine,
  priceQuote,
  roundMoney,
  sumCategories,
  tierDiscountPct,
  type LineCostInput,
} from './engine';
import { fdmMachine, pla, pricing, resin, slaMachine } from '../../test/fixtures';

describe('machineHourlyRate', () => {
  it('spreads depreciation and maintenance over productive hours', () => {
    const m = { ...fdmMachine(), purchasePrice: 1000, lifespanYears: 2, maintenancePerYear: 100, utilizationPct: 50 };
    // (500 + 100) / (8760 * 0.5)
    expect(machineHourlyRate(m)).toBeCloseTo(600 / 4380, 6);
  });
  it('uses the manual rate when selected', () => {
    expect(machineHourlyRate({ ...fdmMachine(), rateMode: 'manual', manualRate: 3.5 })).toBe(3.5);
  });
  it('never divides by zero', () => {
    const r = machineHourlyRate({ ...fdmMachine(), lifespanYears: 0, utilizationPct: 0 });
    expect(Number.isFinite(r)).toBe(true);
  });
});

describe('materialPricePerGram', () => {
  it('handles kg, spool and liter pricing', () => {
    expect(materialPricePerGram({ priceUnit: 'kg', price: 20, spoolWeightG: 0, density: 1.24 })).toBeCloseTo(0.02);
    expect(materialPricePerGram({ priceUnit: 'spool', price: 25, spoolWeightG: 750, density: 1.24 })).toBeCloseTo(25 / 750);
    // 1 L of 1.1 g/cm3 resin weighs 1100 g
    expect(materialPricePerGram({ priceUnit: 'liter', price: 33, spoolWeightG: 0, density: 1.1 })).toBeCloseTo(0.03);
  });
});

describe('tiers, markup, margin, failure', () => {
  const tiers = [
    { minQty: 50, discountPct: 15 },
    { minQty: 10, discountPct: 5 },
    { minQty: 25, discountPct: 10 },
  ];
  it('picks the highest tier reached, regardless of order', () => {
    expect(tierDiscountPct(tiers, 1)).toBe(0);
    expect(tierDiscountPct(tiers, 10)).toBe(5);
    expect(tierDiscountPct(tiers, 49)).toBe(10);
    expect(tierDiscountPct(tiers, 500)).toBe(15);
  });
  it('markup is on cost, margin is on price', () => {
    expect(applyMarkup(100, { mode: 'markup', markupPct: 50, marginPct: 0 })).toBeCloseTo(150);
    expect(applyMarkup(60, { mode: 'margin', markupPct: 0, marginPct: 40 })).toBeCloseTo(100);
  });
  it('failure buffer is the expected reprint cost', () => {
    expect(failureBuffer(90, 10)).toBeCloseTo(10);
    expect(failureBuffer(100, 0)).toBe(0);
  });
});

const fdmLine = (over: Partial<LineCostInput> = {}): LineCostInput => ({
  quantity: 1,
  technology: 'FDM',
  estimate: { timeHours: 2, materialGrams: 50, partsPerBuild: 20, idleMachineHours: 0 },
  machine: { ...fdmMachine(), rateMode: 'manual', manualRate: 1, powerW: 100, consumablesPerHour: 0.1 },
  material: { ...pla(), priceUnit: 'kg', price: 20, wastePct: 10 },
  postProcessMinutes: 6,
  extraCostPerPart: 0.5,
  ...over,
});

describe('priceLine', () => {
  const s = {
    ...pricing(),
    electricityRate: 0.2,
    laborRate: 30,
    failureRatePct: 0,
    setupMinutesPerLine: 6,
    markupPct: 100,
    mode: 'markup' as const,
    tiers: [],
  };
  it('itemizes every cost component', () => {
    const l = priceLine(fdmLine(), s);
    expect(l.perPart.material).toBeCloseTo(50 * 1.1 * 0.02); // 1.10
    expect(l.perPart.machine).toBeCloseTo(2);
    expect(l.perPart.electricity).toBeCloseTo(0.1 * 2 * 0.2); // 0.04
    expect(l.perPart.consumables).toBeCloseTo(0.2);
    expect(l.perPart.labor).toBeCloseTo(3);
    expect(l.perPart.setup).toBeCloseTo(3);
    expect(l.perPart.extras).toBeCloseTo(0.5);
    expect(l.cost).toBeCloseTo(1.1 + 2 + 0.04 + 0.2 + 3 + 3 + 0.5);
    expect(l.price).toBeCloseTo(l.cost * 2);
    expect(sumCategories(l.total)).toBeCloseTo(l.cost);
  });
  it('amortizes setup across quantity and applies tier discounts', () => {
    const tiers = [{ minQty: 10, discountPct: 10 }];
    const one = priceLine(fdmLine(), { ...s, tiers });
    const ten = priceLine(fdmLine({ quantity: 10 }), { ...s, tiers });
    expect(ten.perPart.setup).toBeCloseTo(one.perPart.setup / 10);
    expect(ten.discountPct).toBe(10);
    expect(ten.unitPrice).toBeLessThan(one.unitPrice);
    expect(ten.price).toBeCloseTo(ten.listPrice * 0.9);
  });
  it('charges resin wash/cure per build, shared by parts on the plate', () => {
    const line = (q: number) =>
      priceLine(
        {
          ...fdmLine({ quantity: q }),
          technology: 'SLA',
          machine: { ...slaMachine(), washCureCost: 4 },
          material: resin(),
          estimate: { timeHours: 1, materialGrams: 10, partsPerBuild: 4, idleMachineHours: 0 },
        },
        s,
      );
    expect(line(4).perPart.processing).toBeCloseTo(1); // one build of 4
    expect(line(5).perPart.processing).toBeCloseTo(8 / 5); // two builds
    expect(line(5).builds).toBe(2);
  });
  it('adds failure buffer to production costs only', () => {
    const l = priceLine(fdmLine(), { ...s, failureRatePct: 10 });
    const exposed = l.perPart.material + l.perPart.machine + l.perPart.electricity + l.perPart.consumables;
    expect(l.perPart.failure).toBeCloseTo(exposed / 9);
  });
  it('counts idle machine hours (SLS cool-down) for machine cost but not electricity', () => {
    const a = priceLine(fdmLine({ estimate: { timeHours: 2, materialGrams: 50, partsPerBuild: 1, idleMachineHours: 3 } }), s);
    expect(a.perPart.machine).toBeCloseTo(5);
    expect(a.perPart.electricity).toBeCloseTo(0.04);
  });
});

describe('priceQuote', () => {
  const s = {
    ...pricing(),
    laborRate: 60,
    setupMinutesPerJob: 10,
    packagingPerJob: 2,
    markupPct: 50,
    mode: 'markup' as const,
    minOrderCharge: 0,
    shippingPerJob: 8,
    taxPct: 10,
    taxShipping: false,
    rushMultiplier: 1.5,
    failureRatePct: 0,
    setupMinutesPerLine: 0,
    tiers: [],
  };
  const l = priceLine(fdmLine(), s);
  it('adds job setup and packaging with markup, shipping and tax', () => {
    const q = priceQuote([l], s, { rush: false, shippingOverride: null });
    expect(q.jobSetupPrice).toBeCloseTo(10 * 1.5);
    expect(q.packagingPrice).toBeCloseTo(3);
    expect(q.subtotal).toBeCloseTo(l.price + 15 + 3);
    expect(q.shipping).toBe(8);
    expect(q.tax).toBeCloseTo(q.subtotal * 0.1);
    expect(q.total).toBeCloseTo(q.subtotal + 8 + q.tax);
    expect(q.profit).toBeCloseTo(q.subtotal - (l.cost + 10 + 2));
  });
  it('taxes shipping when configured and honours overrides', () => {
    const q = priceQuote([l], { ...s, taxShipping: true }, { rush: false, shippingOverride: 20 });
    expect(q.shipping).toBe(20);
    expect(q.tax).toBeCloseTo((q.subtotal + 20) * 0.1);
  });
  it('applies the rush multiplier, then the minimum order charge', () => {
    const base = priceQuote([l], s, { rush: false, shippingOverride: null });
    const rush = priceQuote([l], s, { rush: true, shippingOverride: null });
    expect(rush.subtotal).toBeCloseTo(base.subtotal * 1.5);
    const min = priceQuote([l], { ...s, minOrderCharge: 500 }, { rush: false, shippingOverride: null });
    expect(min.subtotal).toBe(500);
    expect(min.minimumAdjustment).toBeCloseTo(500 - base.subtotal);
  });
  it('is zero for an empty quote', () => {
    const q = priceQuote([], { ...s, minOrderCharge: 50 }, { rush: true, shippingOverride: null });
    expect(q.total).toBe(0);
  });
  it('reports margin consistent with margin pricing mode', () => {
    const sm = { ...s, mode: 'margin' as const, marginPct: 40, packagingPerJob: 0, setupMinutesPerJob: 0, taxPct: 0 };
    const q = priceQuote([priceLine(fdmLine(), sm)], sm, { rush: false, shippingOverride: 0 });
    expect(q.marginPct).toBeCloseTo(40);
  });
});

describe('roundMoney', () => {
  it('respects currency minor units', () => {
    expect(roundMoney(1.005, 'USD')).toBe(1.01);
    expect(roundMoney(1234.5, 'JPY')).toBe(1235);
  });
});
