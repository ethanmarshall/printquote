import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { handoffId, putHandoff, takeHandoff } from './handoff';

describe('hand-off from the hosting site', () => {
  it('reads the id from the hash', () => {
    expect(handoffId('#handoff=abc-123_x')).toBe('abc-123_x');
    expect(handoffId('#view=quote&handoff=abcdef')).toBe('abcdef');
    expect(handoffId('#handoff=a')).toBeNull();
    expect(handoffId('#handoff=../../x')).toBeNull();
    expect(handoffId('')).toBeNull();
  });

  it('takes the files once', async () => {
    const data = new Uint8Array([1, 2, 3]).buffer;
    await putHandoff('id-one-1', [
      { name: 'box-base.stl', data },
      { name: 'bad', data: 'nope' as unknown as ArrayBuffer },
    ]);
    const got = await takeHandoff('id-one-1');
    expect(got.map((g) => g.name)).toEqual(['box-base.stl']);
    expect(new Uint8Array(got[0].buffer)).toEqual(new Uint8Array([1, 2, 3]));
    expect(await takeHandoff('id-one-1')).toEqual([]);
  });

  it('ignores old or missing entries', async () => {
    await putHandoff('id-old-1', [{ name: 'a.stl', data: new ArrayBuffer(4) }], Date.now() - 60 * 60 * 1000);
    expect(await takeHandoff('id-old-1')).toEqual([]);
    expect(await takeHandoff('id-none-1')).toEqual([]);
  });
});
