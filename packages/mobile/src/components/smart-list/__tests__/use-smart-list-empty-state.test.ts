// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

import { useSmartListEmptyState } from '../use-smart-list-empty-state';

type Args = Parameters<typeof useSmartListEmptyState>[0];

const emptyState = (args: Partial<Args>) =>
  renderHook(() =>
    useSmartListEmptyState({
      type: 'FIVE_STARS',
      failed: false,
      emptyKind: null,
      queriedName: '',
      ownEmptyState: undefined,
      onRetry: vi.fn(),
      onClearFilters: vi.fn(),
      ...args,
    }),
  ).result.current;

describe('useSmartListEmptyState on Liked Climbs (FIVE_STARS)', () => {
  it('says how a climb gets there, in both looks', () => {
    expect(emptyState({})).toEqual({
      emptyMessage: 'library.smart.fiveStars.empty.title',
      emptyState: {
        icon: 'star',
        title: 'library.smart.fiveStars.empty.title',
        supporting: 'library.smart.fiveStars.empty.supporting',
        supportingOnGlass: true,
      },
      emptyIcon: 'star',
      emptyAction: undefined,
    });
  });

  it('gives way to a failed load and to a filter that matched nothing', () => {
    expect(emptyState({ failed: true })).toMatchObject({ emptyState: { icon: 'error' }, emptyIcon: 'error' });
    expect(emptyState({ emptyKind: 'noMatch' })).toMatchObject({ emptyState: { icon: 'filter' }, emptyIcon: 'filter' });
  });

  it('leaves a list without words of its own to the general message', () => {
    expect(emptyState({ type: 'PROJECTS' })).toMatchObject({
      emptyMessage: 'library.smart.empty',
      emptyState: undefined,
      emptyIcon: undefined,
    });
  });
});
