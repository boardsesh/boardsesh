// @vitest-environment jsdom
import { cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const app = vi.hoisted(() => ({
  isAdmin: false,
  /** Whether each look at it asked the server. */
  asked: [] as boolean[],
  canReviewSpray: false,
  hasFeed: true,
  pushed: [] as string[],
}));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: (href: string) => app.pushed.push(href) }) }));
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../lib/graphql/hooks/use-is-admin', () => ({
  useIsAdmin: ({ enabled = true }: { enabled?: boolean } = {}) => {
    app.asked.push(enabled);
    return { isAdmin: enabled && app.isAdmin, isLoading: false };
  },
}));
vi.mock('../../../lib/spray/use-spray-moderation', () => ({
  useSprayModerationAccess: () => ({ canReview: app.canReviewSpray }),
}));
vi.mock('../../../providers/feature-flags-provider', () => ({ useClimbModerationEnabled: () => app.hasFeed }));
vi.mock('../../Button', () => ({
  Button: ({ title, onPress }: { title: string; onPress: () => void }) => <button onClick={onPress}>{title}</button>,
}));

import { ModerationQueueLinks } from '../ModerationQueueLinks';
import { useHasModeration } from '../use-has-moderation';

beforeEach(() => {
  Object.assign(app, { isAdmin: false, asked: [], canReviewSpray: false, hasFeed: true, pushed: [] });
});
afterEach(cleanup);

describe('the ways to the queues', () => {
  it('are not there for a climber, nor for an admin of Spraywalls only', () => {
    render(<ModerationQueueLinks />);
    expect(screen.queryAllByRole('button')).toEqual([]);
    cleanup();
    app.canReviewSpray = true;
    render(<ModerationQueueLinks />);
    expect(screen.getAllByRole('button').map(({ textContent }) => textContent)).toEqual(['Spraywall reports']);
  });

  it('open the reported videos, links, climbers, comments and gym notices for an admin', () => {
    app.isAdmin = true;
    render(<ModerationQueueLinks />);
    const buttons = screen.getAllByRole('button');
    expect(buttons.map(({ textContent }) => textContent)).toEqual([
      'Reported videos',
      'Reported links',
      'Reported climbers',
      'Reported comments',
      'Reported gym notices',
    ]);
    buttons.forEach((button) => fireEvent.click(button));
    expect(app.pushed).toEqual([
      '/moderation/videos',
      '/moderation/links',
      '/moderation/climbers',
      '/moderation/comments',
      '/moderation/gym-notices',
    ]);
  });
});

describe('the row in the menu', () => {
  const hasRow = () => renderHook(useHasModeration).result.current;

  it('is for everyone while the community’s reports are on, without asking who is an admin', () => {
    expect([hasRow(), app.asked]).toEqual([true, [false]]);
  });

  it('stays for admins when those are switched off, as reports on videos can’t be', () => {
    app.hasFeed = false;
    expect(hasRow()).toBe(false);
    app.isAdmin = true;
    expect(hasRow()).toBe(true);
  });
});
