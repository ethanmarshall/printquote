import { jsPDF } from 'jspdf';
import { autoTable } from 'jspdf-autotable';
import type { AppSettings, Quote, StoredModel } from '../../types';
import type { QuoteResult } from '../pricing/quote';
import { formatMoney } from '../pricing/engine';
import { formatHours } from '../geometry/estimate';

function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [15, 118, 110];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const textOn = (rgb: [number, number, number]): [number, number, number] =>
  0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2] > 160 ? [17, 24, 39] : [255, 255, 255];

function imageFormat(dataUrl: string) {
  return /^data:image\/jpe?g/i.test(dataUrl) ? 'JPEG' : 'PNG';
}

function imageSize(dataUrl: string): Promise<{ w: number; h: number }> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ w: img.naturalWidth || 1, h: img.naturalHeight || 1 });
    img.onerror = () => resolve({ w: 1, h: 1 });
    img.src = dataUrl;
  });
}

export async function buildQuotePdf(quote: Quote, result: QuoteResult, settings: AppSettings, models: Record<string, StoredModel>): Promise<Blob> {
  const letter = /-(US|CA|MX|PH)$/i.test(settings.pricing.locale);
  const doc = new jsPDF({ unit: 'mm', format: letter ? 'letter' : 'a4' });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 14;
  const brand = hexToRgb(settings.company.brandColor);
  const onBrand = textOn(brand);
  const cur = quote.currency || settings.pricing.currency;
  const money = (v: number) => formatMoney(v, cur, settings.pricing.locale);
  const c = settings.company;

  // Header band
  doc.setFillColor(...brand);
  doc.rect(0, 0, W, 34, 'F');
  let x = M;
  if (c.logoDataUrl) {
    try {
      const { w, h } = await imageSize(c.logoDataUrl);
      const lh = 20;
      const lw = Math.min(50, (w / h) * lh);
      doc.addImage(c.logoDataUrl, imageFormat(c.logoDataUrl), M, 7, lw, (lw * h) / w);
      x = M + lw + 5;
    } catch {
      /* unreadable logo: skip it */
    }
  }
  doc.setTextColor(...onBrand);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(c.name || 'Quote', x, 14);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  const contact = [c.address.replace(/\n/g, ', '), [c.email, c.phone, c.website].filter(Boolean).join('  |  '), c.taxId ? `Tax ID: ${c.taxId}` : ''].filter(
    Boolean,
  );
  contact.forEach((line, i) => doc.text(line, x, 20 + i * 4.2, { maxWidth: W - x - 70 }));
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text('QUOTE', W - M, 14, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(`No. ${quote.number}`, W - M, 20, { align: 'right' });
  doc.text(`Date: ${new Date(quote.createdAt).toLocaleDateString(settings.pricing.locale)}`, W - M, 24.5, { align: 'right' });
  doc.text(`Valid until: ${new Date(quote.validUntil + 'T00:00:00').toLocaleDateString(settings.pricing.locale)}`, W - M, 29, { align: 'right' });

  // Customer
  doc.setTextColor(17, 24, 39);
  let y = 44;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('PREPARED FOR', M, y);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  const cu = quote.customer;
  const custLines = [cu.name, cu.company, cu.address, [cu.email, cu.phone].filter(Boolean).join('  |  ')].filter(Boolean).flatMap((s) => s.split('\n'));
  (custLines.length ? custLines : ['-']).forEach((l, i) => doc.text(l, M, y + 5 + i * 4.6));
  y += 8 + Math.max(1, custLines.length) * 4.6;
  if (quote.rush) {
    doc.setFillColor(254, 243, 199);
    doc.roundedRect(W - M - 38, 40, 38, 8, 1.5, 1.5, 'F');
    doc.setTextColor(146, 64, 14);
    doc.setFont('helvetica', 'bold');
    doc.text('RUSH ORDER', W - M - 19, 45.3, { align: 'center' });
    doc.setTextColor(17, 24, 39);
    doc.setFont('helvetica', 'normal');
  }

  // Line items
  const thumbs: string[] = [];
  const body = result.lines.map((lr) => {
    const l = lr.line;
    thumbs.push(models[l.modelId]?.thumbnail ?? '');
    const size = l.analysis?.bbox.size;
    const dims = size ? `${size.x.toFixed(1)} x ${size.y.toFixed(1)} x ${size.z.toFixed(1)} mm` : '';
    const spec = [
      lr.material?.name,
      lr.quality?.name && `${lr.quality.name} ${(l.layerHeight ?? lr.quality.layerHeight).toFixed(2)} mm layers`,
      lr.machine?.technology === 'FDM' && lr.quality ? `${l.infillPct ?? lr.quality.infillPct}% infill` : '',
    ]
      .filter(Boolean)
      .join(', ');
    const desc = [l.name, spec, dims, l.notes].filter(Boolean).join('\n');
    return [
      '',
      desc,
      String(l.quantity),
      lr.cost ? money(lr.cost.listPrice / lr.cost.quantity) : '-',
      lr.cost && lr.cost.discountPct > 0 ? `${lr.cost.discountPct}%` : '',
      lr.cost ? money(lr.cost.price) : '-',
    ];
  });

  autoTable(doc, {
    startY: y,
    margin: { left: M, right: M, bottom: 18 },
    head: [['', 'Part', 'Qty', 'Unit price', 'Disc.', 'Total']],
    body,
    theme: 'striped',
    headStyles: { fillColor: brand, textColor: onBrand, fontStyle: 'bold', fontSize: 9 },
    styles: { fontSize: 8.5, cellPadding: 2, valign: 'middle', textColor: [17, 24, 39] },
    columnStyles: {
      0: { cellWidth: 20, minCellHeight: 20 },
      2: { halign: 'right', cellWidth: 12 },
      3: { halign: 'right', cellWidth: 26 },
      4: { halign: 'right', cellWidth: 14 },
      5: { halign: 'right', cellWidth: 28, fontStyle: 'bold' },
    },
    didParseCell: (d) => {
      if (d.section === 'head' && d.column.index >= 2) d.cell.styles.halign = 'right';
    },
    didDrawCell: (d) => {
      if (d.section === 'body' && d.column.index === 0) {
        const img = thumbs[d.row.index];
        if (img) {
          try {
            doc.addImage(img, 'PNG', d.cell.x + 1.5, d.cell.y + 1.5, 17, 17);
          } catch {
            /* thumbnail missing */
          }
        }
      }
    },
  });

  // Totals
  const t = result.totals;
  const rows: [string, string][] = [['Parts subtotal', money(t.lineSubtotal)]];
  if (t.discountTotal > 0) rows.push(['Includes quantity discounts', `-${money(t.discountTotal)}`]);
  if (t.jobSetupPrice + t.packagingPrice > 0) rows.push(['Setup and handling', money(t.jobSetupPrice + t.packagingPrice)]);
  if (t.rushAdjustment > 0) rows.push([`Rush (x${settings.pricing.rushMultiplier})`, money(t.rushAdjustment)]);
  if (t.minimumAdjustment > 0) rows.push(['Minimum order adjustment', money(t.minimumAdjustment)]);
  if (t.shipping > 0) rows.push(['Shipping', money(t.shipping)]);
  if (t.tax > 0) rows.push([`${settings.pricing.taxLabel || 'Tax'} (${settings.pricing.taxPct}%)`, money(t.tax)]);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  y = ((doc as any).lastAutoTable?.finalY ?? y) + 6;
  if (y + rows.length * 6 + 16 > H - 20) {
    doc.addPage();
    y = 20;
  }
  doc.setFontSize(9.5);
  rows.forEach(([k, v]) => {
    doc.setTextColor(75, 85, 99);
    doc.text(k, W - M - 60, y);
    doc.setTextColor(17, 24, 39);
    doc.text(v, W - M, y, { align: 'right' });
    y += 5.5;
  });
  doc.setFillColor(...brand);
  doc.rect(W - M - 64, y - 2, 64, 10, 'F');
  doc.setTextColor(...onBrand);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.text('Total', W - M - 60, y + 4.6);
  doc.text(money(t.total), W - M - 2, y + 4.6, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(17, 24, 39);
  y += 18;

  const block = (title: string, text: string) => {
    if (!text.trim()) return;
    const lines = doc.splitTextToSize(text, W - 2 * M) as string[];
    if (y + 8 + lines.length * 4.2 > H - 18) {
      doc.addPage();
      y = 20;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.text(title, M, y);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(55, 65, 81);
    doc.text(lines, M, y + 5);
    doc.setTextColor(17, 24, 39);
    y += 9 + lines.length * 4.2;
  };
  const totalHours = result.lines.reduce((a, l) => a + (l.estimate ? l.estimate.timeHours * l.line.quantity : 0), 0);
  block('Notes', quote.notes);
  block('Production estimate', `Approximately ${formatHours(totalHours)} of machine time. Print time and material use are estimates.`);
  block('Terms', quote.terms);

  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFontSize(7.5);
    doc.setTextColor(120, 120, 120);
    doc.text(`${c.name}  |  Quote ${quote.number}`, M, H - 8);
    doc.text(`Page ${i} of ${pages}`, W - M, H - 8, { align: 'right' });
  }
  return doc.output('blob');
}
