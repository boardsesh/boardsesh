// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ImportJob, ImportSlot } from '../../../lib/attempts/import-job-state';

const said = vi.hoisted(() => vi.fn<(words: string) => void>());
vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values: { count?: number } = {}) => [key, values.count].filter(Boolean).join(' '),
  }),
}));
vi.mock('../../../lib/announce-queued', () => ({ announceQueued: said }));

const { useSpokenImport } = await import('../use-import-text');

/** An import that is over, without this many of its videos. */
const lost = (count: number) =>
  ({
    phase: 'done',
    total: 5,
    repeats: 0,
    slots: Array.from({ length: count }, (_, index) => ({ index, state: 'failed', problem: 'lost' }) as ImportSlot),
  }) as unknown as ImportJob;
const words = () => said.mock.calls.map(([each]) => each);
const listen = (job: ImportJob | null, isInFront = true) =>
  renderHook(({ job: now, isInFront: seen }) => useSpokenImport(now, seen), { initialProps: { job, isInFront } });

afterEach(() => {
  cleanup();
  said.mockClear();
});

describe('what an import has to say, out loud', () => {
  it('says it once, also after another screen was in front', () => {
    const { rerender } = listen(lost(2));
    rerender({ job: lost(2), isInFront: false });
    rerender({ job: lost(2), isInFront: true });
    expect(words()).toEqual(['bulk.arriving.lost 2']);
  });

  it('says something else that happened under another screen, once they are back', () => {
    const { rerender } = listen(lost(2));
    rerender({ job: lost(2), isInFront: false });
    rerender({ job: lost(1), isInFront: false });
    expect(words()).toEqual(['bulk.arriving.lost 2']);
    rerender({ job: lost(1), isInFront: true });
    expect(words()).toEqual(['bulk.arriving.lost 2', 'bulk.arriving.lost 1']);
  });

  it('says the same words of a new import again', () => {
    const { rerender } = listen(lost(2));
    rerender({ job: null, isInFront: true });
    rerender({ job: lost(2), isInFront: true });
    expect(words()).toHaveLength(2);
  });
});
