// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ImportJob, ImportSlot } from '../../../lib/attempts/import-job-state';
import { useImportText } from '../use-import-text';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, number>) => [key, ...Object.values(values ?? {})].join(' '),
  }),
}));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('../../../lib/attempts/import-job', () => ({
  canRetry: ({ problem }: ImportSlot) => problem !== 'damaged',
}));
afterEach(cleanup);

const slot = (patch: Partial<ImportSlot>) => ({ state: 'failed', slow: false, ...patch }) as ImportSlot;
const say = (patch: Partial<ImportJob>) =>
  renderHook(() =>
    useImportText({ phase: 'done', total: 12, repeats: 0, slots: [], landed: [], ...patch } as ImportJob),
  ).result.current;

describe('what an import says', () => {
  it('counts what is handled, and mentions the wait only when nothing moves', () => {
    const slots = [slot({ state: 'loading' }), slot({ state: 'waiting' })];
    expect(say({ phase: 'importing', slots })).toEqual({ text: 'bulk.importing 11 12', detail: undefined });
    slots[0].slow = true;
    expect(say({ phase: 'importing', slots }).detail).toBe('bulk.arriving.waiting');
  });

  it('names the problem the climber can do something about', () => {
    const failed = (...problems: ImportSlot['problem'][]) =>
      say({ slots: problems.map((problem) => slot({ problem })) }).text;
    expect(failed('damaged', 'full')).toBe('bulk.arriving.full');
    expect(failed('unreadable', 'offline')).toBe('bulk.arriving.offline 1');
    expect(failed('unreadable', 'damaged')).toBe('bulk.arriving.missed 2');
    expect(failed('unreadable', 'lost')).toBe('bulk.arriving.missed 2');
    expect(failed('lost', 'lost')).toBe('bulk.arriving.lost 2');
    expect(failed('damaged')).toBe('bulk.arriving.unreadable 1');
    expect(say({ repeats: 3 })).toEqual({ text: 'bulk.arriving.repeats 3' });
  });
});
