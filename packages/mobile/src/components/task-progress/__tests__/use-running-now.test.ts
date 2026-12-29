// @vitest-environment jsdom
// The Home and Settings rows' data: nothing with the flag off, whatever is in the registry.
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_SUMMARY, settingsAttentionRow } from '@boardsesh/long-tasks';

const flag = vi.hoisted(() => ({ isOn: true, automatic: 0 }));
vi.mock('react-i18next', () => {
  const t = (key: string) => key;
  return { useTranslation: () => ({ t }) };
});
vi.mock('../../../lib/long-tasks/long-tasks-flag', () => ({ isLongTasksOn: () => flag.isOn }));
vi.mock('../../../lib/long-tasks/hooks', () => ({
  useTask: () => undefined,
  useTaskSummary: () => ({
    ...EMPTY_SUMMARY,
    needsLookCount: 1,
    automaticNeedsLookCount: flag.automatic,
    worst: flag.automatic ? null : 'failed',
  }),
}));
vi.mock('../../../lib/long-tasks/task-surfaces', () => ({ useLeadTaskId: () => '' }));
vi.mock('../task-words', () => ({ useTaskWords: () => ({}) }));

import { useRunningNow } from '../use-running-now';

beforeEach(() => {
  flag.isOn = true;
  flag.automatic = 0;
});

describe('the Running now rows', () => {
  it('say what needs a look with the flag on', () => {
    expect(renderHook(() => useRunningNow()).result.current).toMatchObject({ kind: 'needs-look', count: 1 });
  });

  it('say nothing on Home about a failure nobody asked for, and still lead to it from Settings', () => {
    flag.automatic = 1;
    expect(renderHook(() => useRunningNow()).result.current).toBeNull();
    expect(renderHook(() => useRunningNow(settingsAttentionRow)).result.current).toMatchObject({
      kind: 'needs-look',
      label: 'mobile.longTasks.sections.needs-look',
      count: 1,
    });
  });

  it('are not there with the flag off, with the same task in the registry', () => {
    flag.isOn = false;
    expect(renderHook(() => useRunningNow()).result.current).toBeNull();
  });
});
