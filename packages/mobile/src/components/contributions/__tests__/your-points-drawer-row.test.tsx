// @vitest-environment jsdom
// The drawer's "Your points" row (#8409) shows only once there is a standing:
// not while it loads, not while the server flag is off.
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ContributionStanding } from '@boardsesh/graphql/operations';

const state = vi.hoisted(() => ({
  standing: undefined as ContributionStanding | null | undefined,
  userIds: [] as Array<string | undefined>,
}));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../hooks/use-current-user-id', () => ({ useStoredUserId: () => ({ userId: 'user-1' }) }));
vi.mock('../use-contribution-points', () => ({
  useContributionStanding: (userId: string | undefined) => {
    state.userIds.push(userId);
    return { data: state.standing };
  },
}));
vi.mock('../../user-drawer/DrawerRow', () => ({
  DrawerRow: ({ title, icon, onPress }: { title: string; icon: string; onPress: () => void }) =>
    createElement('button', { onClick: onPress, 'data-icon': icon }, title),
}));

import { STORY_STANDING } from '../../../dev/fixtures/contributions';
import { YourPointsDrawerRow } from '../YourPointsDrawerRow';

afterEach(() => {
  cleanup();
  state.standing = undefined;
  state.userIds = [];
});

describe('YourPointsDrawerRow', () => {
  it('stays hidden while the standing loads', () => {
    const { container } = render(createElement(YourPointsDrawerRow, { onPress: vi.fn() }));
    expect(container.textContent).toBe('');
    expect(state.userIds).toContain('user-1');
  });

  it('stays hidden while the server flag is off', () => {
    state.standing = null;
    const { container } = render(createElement(YourPointsDrawerRow, { onPress: vi.fn() }));
    expect(container.textContent).toBe('');
  });

  it('shows the row once there is a standing', () => {
    state.standing = STORY_STANDING;
    const onPress = vi.fn();
    render(createElement(YourPointsDrawerRow, { onPress }));
    const row = screen.getByText('drawer.row');
    expect(row.getAttribute('data-icon')).toBe('chart.bar');
    fireEvent.click(row);
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});
