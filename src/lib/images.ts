import { readFileAsDataUrl } from './platform';

/** Convert any image (including SVG) to a PNG data URL no larger than maxPx, for the PDF header. */
export async function logoToPng(file: File, maxPx = 600): Promise<string> {
  const src = await readFileAsDataUrl(file);
  const img = new Image();
  await new Promise((res, rej) => {
    img.onload = res;
    img.onerror = () => rej(new Error('Could not read that image.'));
    img.src = src;
  });
  const scale = Math.min(1, maxPx / Math.max(img.naturalWidth || maxPx, img.naturalHeight || maxPx));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round((img.naturalWidth || maxPx) * scale));
  c.height = Math.max(1, Math.round((img.naturalHeight || maxPx) * scale));
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/png');
}
