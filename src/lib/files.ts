import type { ImportItem } from '../store/app';

/** Read dropped or picked files into memory for the import pipeline. */
export async function filesToItems(files: FileList | File[]): Promise<ImportItem[]> {
  return Promise.all([...files].map(async (f) => ({ name: f.name, buffer: await f.arrayBuffer() })));
}
