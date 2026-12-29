// @vitest-environment jsdom
// The Home and Settings rows' data.
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_SUMMARY, settingsAttentionRow } from '@boardsesh/long-tasks';

const phone = vi.hoisted(() => ({ automatic: 0 }));
vi.mock('react-i18next', () => {
  const t = (key: string) => key;
  return { useTranslation: () => ({ t }) };
});
vi.mock('../../../lib/long-tasks/hooks', () => ({
  useTask: () => undefined,
  useTaskSummary: () => ({
    ...EMPTY_SUMMARY,
    needsLookCount: 1,
    automaticNeedsLookCount: phone.automatic,
    worst: phone.automatic ? null : 'failed',
  }),
}));
vi.mock('../../../lib/long-tasks/task-surfaces', () => ({ useLeadTaskId: () => '' }));
vi.mock('../task-words', () => ({ useTaskWords: () => ({}) }));

import { useRunningNow } from '../use-running-now';

beforeEach(() => {
  phone.automatic = 0;
});

describe('the Running now rows', () => {
  it('say what needs a look', () => {
    expect(renderHook(() => useRunningNow()).result.current).toMatchObject({ kind: 'needs-look', count: 1 });
  });

  it('say nothing on Home about a failure nobody asked for, and still lead to it from Settings', () => {
    phone.automatic = 1;
    expect(renderHook(() => useRunningNow()).result.current).toBeNull();
    expect(renderHook(() => useRunningNow(settingsAttentionRow)).result.current).toMatchObject({
      kind: 'needs-look',
      label: 'mobile.longTasks.sections.needs-look',
      count: 1,
    });
  });
});
