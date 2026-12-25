// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GroupedNotification } from '@boardsesh/shared-schema';

const app = vi.hoisted(() => ({
  account: 1,
  pushed: [] as unknown[],
  read: [] as string[],
  climbs: [] as string[],
  alerts: [] as string[],
  reported: [] as unknown[],
}));
const server = vi.hoisted(() => ({ betaLinkTakenOffReason: vi.fn() }));

vi.mock('react-native', () => ({
  Alert: { alert: (title: string, body?: string) => app.alerts.push([title, body].filter(Boolean).join('\n')) },
}));
vi.mock('expo-router', () => {
  const router = { push: (href: unknown) => app.pushed.push(href) };
  return { useRouter: () => router };
});
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => app.account,
  isAuthCredentialGenerationCurrent: (generation: number) => generation === app.account,
}));
vi.mock('../../../lib/boards/use-activate-board', () => ({ useActivateBoard: () => async () => {} }));
vi.mock('../../../lib/error-reporting', () => ({
  reportError: () => {},
  reportHandledError: (_error: unknown, context: unknown) => app.reported.push(context),
}));
vi.mock('../../../lib/graphql/hooks/fetch-board-by-uuid', () => ({ fetchBoardByUuid: async () => null }));
vi.mock('../../../lib/graphql/hooks/use-notifications', () => ({
  useMarkGroupAsRead: () => ({ mutate: ({ uuid }: { uuid: string }) => app.read.push(uuid) }),
}));
vi.mock('../../../lib/graphql/use-active-board', () => ({
  useActiveBoard: () => ({ data: undefined }),
  getActiveBoardWriteGeneration: () => 0,
}));
vi.mock('../../../lib/link-reports/beta-link-report-requests', () => server);
vi.mock('../../../lib/open-climb-in-play-drawer', () => ({
  openClimbInPlayDrawer: ({ climbUuid }: { climbUuid: string }) => app.climbs.push(climbUuid),
}));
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
import type { ReportAnswerType } from '../report-answer-notice';
import { useNotificationNavigation } from '../use-notification-navigation';

const { t } = reactI18next.useTranslation('notifications');

/** As the feed sends it: nobody's name in it. */
const notice = (type: ReportAnswerType, changes: Partial<GroupedNotification> = {}) =>
  ({
    uuid: 'group-1',
    type,
    entityType: null,
    entityId: null,
    actorCount: 0,
    actors: [],
    isRead: false,
    createdAt: '2026-12-25T10:00:00.000Z',
    ...changes,
  }) as unknown as GroupedNotification;
const answered = (entityId: string | null = 'morgan') => notice('climber_report_answered', { entityId });
const ON_A_CLIMB = {
  entityId: 'kilter:climb-1:https://www.instagram.com/reel/One/',
  climbName: 'Floats Your Boat',
  climbUuid: 'climb-1',
  boardType: 'kilter',
  climbLayoutId: 8,
  climbAngle: 40,
};

function says(notification: GroupedNotification) {
  const { textI18nKey, params } = notificationCopy(notification, 'Someone');
  return t(textI18nKey, params as Record<string, string>);
}
const settled = () =>
  act(async () => {
    for (let turn = 0; turn < 3; turn += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  });
const page = () => renderHook(() => useNotificationNavigation(() => {}));
async function tap(notification: GroupedNotification) {
  page().result.current(notification);
  await settled();
}

beforeEach(() => {
  Object.assign(app, { account: 1, pushed: [], read: [], climbs: [], alerts: [], reported: [] });
  server.betaLinkTakenOffReason.mockReset();
  server.betaLinkTakenOffReason.mockResolvedValue('ABUSE');
});
afterEach(cleanup);

describe('the answer to a report about a climber', () => {
  it('thanks them, and says neither who it was about nor what we did', () => {
    expect(says(answered())).toBe('We looked at your report about a climber. Thanks for telling us');
    expect(notificationIconName('climber_report_answered')).toBe('checkmark.circle.fill');
  });

  it('opens the profile of the climber they reported', async () => {
    await tap(answered());
    expect(app.pushed).toEqual([{ pathname: '/users/[userId]', params: { userId: 'morgan' } }]);
    expect(app.read).toEqual(['group-1']);
  });

  it('is only marked as read when it does not say who', async () => {
    await tap(answered(null));
    expect([app.pushed, app.read, app.climbs]).toEqual([[], ['group-1'], []]);
  });
});

describe('the answer to a report about a link', () => {
  it.each([
    [
      'beta_link_report_taken_off',
      'We took off the link you reported on Floats Your Boat',
      'We took off the link you reported',
    ],
    [
      'beta_link_report_left_on',
      // Also for a link that was gone when an admin closed its reports, so it may not say that it is on.
      "We checked the link you reported on Floats Your Boat. We didn't take it off, but you won't see it",
      "We checked the link you reported. We didn't take it off, but you won't see it",
    ],
  ] as const)('%s says what became of it, also without a climb', (type, onClimb, without) => {
    expect([says(notice(type, ON_A_CLIMB)), says(notice(type))]).toEqual([onClimb, without]);
    expect(notificationIconName(type)).toBe('checkmark.circle.fill');
  });

  it.each(['beta_link_report_taken_off', 'beta_link_report_left_on'] as const)(
    '%s opens the climb, when there is one',
    async (type) => {
      await tap(notice(type));
      expect([app.climbs, app.read]).toEqual([[], ['group-1']]);
      // The climb is gone or closed to them. The server still says which one it was.
      await tap(notice(type, { ...ON_A_CLIMB, climbName: null, climbLayoutId: null, climbAngle: null }));
      expect(app.climbs).toEqual([]);
      await tap(notice(type, ON_A_CLIMB));
      expect(app.climbs).toEqual(['climb-1']);
      expect(server.betaLinkTakenOffReason).not.toHaveBeenCalled();
    },
  );
});

describe('a link that came off', () => {
  const cameOff = notice('beta_link_taken_off', ON_A_CLIMB);

  it('is told to whoever added it, also without a climb', () => {
    expect(says(cameOff)).toBe('We took your video link off Floats Your Boat');
    expect(says(notice('beta_link_taken_off'))).toBe('We took one of your video links off a climb');
    expect(notificationIconName('beta_link_taken_off')).toBe('visibility.off');
  });

  it.each([
    ['DID_NOT_AGREE', 'Someone in it didn’t agree.'],
    ['ABUSE', 'It shows nudity, hate or abuse.'],
    ['CHILD_OR_PRIVATE', 'It shows a child or private details.'],
    ['SPAM', 'It’s spam or an ad.'],
    ['NOT_THE_CLIMB', 'It shows another climb, or no climbing.'],
    ['OTHER', 'It breaks the rules for videos.'],
    ['SOMETHING_NEWER', 'It breaks the rules for videos.'],
  ])('for %s says "%s" on a tap, and where to write', async (reason, words) => {
    server.betaLinkTakenOffReason.mockResolvedValue(reason);
    await tap(cameOff);
    expect(server.betaLinkTakenOffReason).toHaveBeenCalledWith('group-1');
    expect(app.alerts).toEqual([`Why your link came off\n${words}\n\nNot right? Write to legal@boardsesh.com.`]);
    expect([app.climbs, app.pushed, app.read]).toEqual([[], [], ['group-1']]);
  });

  it('is back when the server has no reason any more', async () => {
    server.betaLinkTakenOffReason.mockResolvedValue(null);
    await tap(cameOff);
    expect(app.alerts).toEqual(['Your link is back on the climb']);
  });

  it('says so when the reason could not be asked for', async () => {
    server.betaLinkTakenOffReason.mockRejectedValue(new Error('offline'));
    await tap(cameOff);
    expect(app.alerts).toEqual(["That didn't open\nCheck your signal and try again."]);
    expect(app.reported).toEqual([{ tags: { source: 'beta-link-report', op: 'why-off' } }]);
  });

  it.each([
    ['they tapped another row', ({ result }: ReturnType<typeof page>) => result.current(answered(null))],
    ['they left the page', ({ unmount }: ReturnType<typeof page>) => unmount()],
    ['they signed out', () => void (app.account = 2)],
  ])('says nothing any more after %s', async (_what, happens) => {
    const open = page();
    open.result.current(cameOff);
    act(() => happens(open));
    await settled();
    expect(app.alerts).toEqual([]);
  });
});
