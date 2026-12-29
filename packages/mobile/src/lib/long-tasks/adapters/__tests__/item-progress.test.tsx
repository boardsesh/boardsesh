// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CloudItem } from '../../../attempts/cloud-queue';
import { showImport, type ImportArchive, type ImportJob, type ImportSlot } from '../../../attempts/import-job-state';

vi.mock('../../../attempts/use-cloud-downloads', () => ({ useCloudItem: vi.fn() }));

import { cloudItemProgress, importItemProgress, importSlotId, type ItemProgress } from '../item-progress';
import { useImportItemProgress } from '../use-item-progress';

const archive = {} as ImportArchive;
const slot = (index: number, patch: Partial<ImportSlot> = {}): ImportSlot => ({
  index,
  state: 'waiting',
  fraction: null,
  received: null,
  slow: false,
  ...patch,
});
const job = (slots: ImportSlot[], landed: string[] = []): ImportJob => ({
  archive,
  phase: 'importing',
  total: slots.length + landed.length,
  landed,
  repeats: 0,
  slots,
});

afterEach(() => {
  cleanup();
  showImport(null);
});

describe('how far one video is', () => {
  const imported: [string, Partial<ImportSlot>, ItemProgress][] = [
    ['waits its turn', {}, { look: 'queued', progress: null }],
    ['on its way, and the phone says nothing', { state: 'loading' }, { look: 'running', progress: null }],
    ['on its way', { state: 'loading', fraction: 0.4 }, { look: 'running', progress: 0.4 }],
    ['still for a while', { state: 'loading', fraction: 0.4, slow: true }, { look: 'running', progress: 0.4 }],
    ['failed', { state: 'failed', problem: 'offline' }, { look: 'failed', progress: null }],
  ];
  it.each(imported)('in an import: %s', (_name, patch, expected) => {
    expect(importItemProgress(job([slot(0), slot(4, patch)]), importSlotId({ index: 4 }))).toEqual(expected);
  });

  it('knows one that is in by the id of its clip, and nothing of the others', () => {
    const current = job([slot(1)], ['clip-1']);
    expect(importItemProgress(current, 'clip-1')).toEqual({ look: 'done', progress: 1 });
    expect(importItemProgress(current, 'clip-2')).toBeNull();
    expect(importItemProgress(current, importSlotId({ index: 7 }))).toBeNull();
    expect(importItemProgress(null, 'clip-1')).toBeNull();
  });

  it('goes through an import once, however many stills ask about it', () => {
    const slots = Array.from({ length: 200 }, (_, index) => slot(index, { state: 'loading', fraction: 0.1 }));
    const current = job(slots, ['clip-1']);
    const read = vi.fn(() => slots);
    Object.defineProperty(current, 'slots', { get: read });
    slots.forEach((one) => expect(importItemProgress(current, importSlotId(one))?.look).toBe('running'));
    expect(importItemProgress(current, 'clip-1')?.look).toBe('done');
    expect(importItemProgress(current, 'nobody')).toBeNull();
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('gives the same answer for a video that did not move, also in the next job', () => {
    const [still, moving] = [0, 1].map((index) => slot(index, { state: 'loading', fraction: 0.1 }));
    const before = job([still, moving]);
    const after = job([still, { ...moving, fraction: 0.2 }]);
    expect(importItemProgress(after, 'slot:0')).toBe(importItemProgress(before, 'slot:0'));
    expect(importItemProgress(after, 'slot:1')).toEqual({ look: 'running', progress: 0.2 });
  });

  const inCloud: [CloudItem | null, ItemProgress | null][] = [
    [null, null],
    [
      { state: 'waiting', hold: null },
      { look: 'queued', progress: null },
    ],
    [
      { state: 'waiting', hold: 'data' },
      { look: 'waiting', progress: null },
    ],
    [
      { state: 'waiting', hold: 'offline' },
      { look: 'waiting', progress: null },
    ],
    [
      { state: 'fetching', fraction: null },
      { look: 'running', progress: null },
    ],
    [
      { state: 'fetching', fraction: 0.7 },
      { look: 'running', progress: 0.7 },
    ],
    [
      { state: 'failed', code: 'gone' },
      { look: 'failed', progress: null },
    ],
    [{ state: 'done' }, { look: 'done', progress: 1 }],
  ];
  it.each(inCloud)('in the iCloud queue: %j', (item, expected) => {
    expect(cloudItemProgress(item)).toEqual(expected);
  });

  it('draws one still again only when its own video moves', () => {
    const first = slot(0, { state: 'loading', fraction: 0.1 });
    const second = slot(1, { state: 'loading', fraction: 0.1 });
    showImport(job([first, second]));
    let draws = 0;
    const { result } = renderHook(() => {
      draws += 1;
      return useImportItemProgress(archive, importSlotId(first));
    });
    act(() => showImport(job([first, { ...second, fraction: 0.8 }])));
    expect(draws).toBe(1);
    act(() => showImport(job([{ ...first, fraction: 0.5 }, second])));
    expect(result.current).toEqual({ look: 'running', progress: 0.5 });
    expect(renderHook(() => useImportItemProgress({} as ImportArchive, importSlotId(first))).result.current).toBeNull();
  });
});
