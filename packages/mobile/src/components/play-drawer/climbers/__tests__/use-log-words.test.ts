// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', () => import('./helpers/english'));
vi.mock('../../../../hooks/use-grade-format', async () => (await import('./helpers/native-stubs')).gradeFormat);
vi.mock('react-native', async () => (await import('./helpers/native-stubs')).reactNative);

import { useLogWords } from '../use-log-words';
import { serverLog } from './helpers/climb-logs-server';

const words = (climbGradeId: number | null = 18) =>
  renderHook(() => useLogWords('kilter', 40, climbGradeId)).result.current;

describe('useLogWords', () => {
  it.each([
    [{ status: 'flash', attemptCount: 1 }, 'Flash · 40°'],
    [{ status: 'send', attemptCount: 4 }, 'Sent in 4 · 40°'],
    [{ status: 'attempt', attemptCount: 1, angle: 45 }, '1 try, no send · 45°'],
    [{ status: 'attempt', attemptCount: 7 }, '7 tries, no send · 40°'],
    // Imported logs can carry no tries at all.
    [{ status: 'send', attemptCount: 0 }, 'Sent in 1 · 40°'],
  ] as const)('says how a log went: %o', (overrides, expected) => {
    expect(words().result(serverLog('a', overrides))).toBe(expected);
  });

  it("mentions their grade only when it is not the climb's, at the board's angle", () => {
    expect(words().graded(serverLog('a', { difficulty: 20 }))).toBe('graded it V20');
    expect(words().graded(serverLog('a', { difficulty: 18 }))).toBeNull();
    expect(words().graded(serverLog('a', { difficulty: null }))).toBeNull();
    // The climb's grade at 45° is not known here, so nothing can disagree with it.
    expect(words().graded(serverLog('a', { difficulty: 20, angle: 45 }))).toBeNull();
  });
});
