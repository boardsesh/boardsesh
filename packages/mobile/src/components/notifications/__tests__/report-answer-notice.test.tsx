// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GroupedNotification } from '@boardsesh/shared-schema';

const app = vi.hoisted(() => ({ pushed: [] as unknown[], read: [] as string[], climbs: 0 }));

vi.mock('react-native', () => ({ Alert: { alert: () => {} } }));
vi.mock('expo-router', () => {
  const router = { push: (href: unknown) => app.pushed.push(href) };
  return { useRouter: () => router };
});
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../lib/boards/use-activate-board', () => ({ useActivateBoard: () => async () => {} }));
vi.mock('../../../lib/error-reporting', () => ({ reportError: () => {}, reportHandledError: () => {} }));
vi.mock('../../../lib/graphql/hooks/fetch-board-by-uuid', () => ({ fetchBoardByUuid: async () => null }));
vi.mock('../../../lib/graphql/hooks/use-notifications', () => ({
  useMarkGroupAsRead: () => ({ mutate: ({ uuid }: { uuid: string }) => app.read.push(uuid) }),
}));
vi.mock('../../../lib/graphql/use-active-board', () => ({
  useActiveBoard: () => ({ data: undefined }),
  getActiveBoardWriteGeneration: () => 0,
}));
vi.mock('../../../lib/open-climb-in-play-drawer', () => ({ openClimbInPlayDrawer: () => (app.climbs += 1) }));
vi.mock('../../../lib/privacy/privacy-cache', () => ({ getCredentialGeneration: () => 0 }));
vi.mock('../../../providers/drawer-host-provider', () => ({ useDrawerHost: () => ({ openPlayDrawer: () => {} }) }));
vi.mock('../../../providers/feature-flags-provider', () => ({
  useClimbModerationEnabled: () => true,
  useDirectoryReportsEnabled: () => true,
}));
vi.mock('../use-open-video-notice', () => ({ useOpenVideoNotice: () => () => {} }));

import { reactI18next } from '../../video-post/__tests__/english';
import { notificationCopy } from '../notification-copy';
import { notificationIconName } from '../notification-icon';
import { useNotificationNavigation } from '../use-notification-navigation';

const { t } = reactI18next.useTranslation('notifications');

/** As the feed sends it: nobody's name, and no climb. */
const answered = (entityId: string | null = 'morgan') =>
  ({
    uuid: 'group-1',
    type: 'climber_report_answered',
    entityType: null,
    entityId,
    actorCount: 0,
    actors: [],
    isRead: false,
    createdAt: '2026-12-25T10:00:00.000Z',
  }) as unknown as GroupedNotification;

beforeEach(() => {
  Object.assign(app, { pushed: [], read: [], climbs: 0 });
});
afterEach(cleanup);

describe('the answer to a report about a climber', () => {
  it('thanks them, and says neither who it was about nor what we did', () => {
    const { textI18nKey, params } = notificationCopy(answered(), 'Someone');
    expect(t(textI18nKey, params as Record<string, string>)).toBe(
      'We looked at your report about a climber. Thanks for telling us',
    );
    expect(notificationIconName('climber_report_answered')).toBe('checkmark.circle.fill');
  });

  it('opens the profile of the climber they reported', () => {
    const { result } = renderHook(() => useNotificationNavigation(() => {}));
    result.current(answered());
    expect(app.pushed).toEqual([{ pathname: '/users/[userId]', params: { userId: 'morgan' } }]);
    expect(app.read).toEqual(['group-1']);
  });

  it('is only marked as read when it does not say who', () => {
    const { result } = renderHook(() => useNotificationNavigation(() => {}));
    result.current(answered(null));
    expect([app.pushed, app.read, app.climbs]).toEqual([[], ['group-1'], 0]);
  });
});
