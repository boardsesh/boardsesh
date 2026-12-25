// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const app = vi.hoisted(() => ({ account: 1, sent: [] as unknown[][] }));
const server = vi.hoisted(() => ({
  blockedUsers: vi.fn(),
  blockUser: vi.fn(),
  unblockUser: vi.fn(),
  reportClimber: vi.fn(),
}));

vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => app.account }));
vi.mock('../../../hooks/use-unsaved-sheet-guard', () => ({
  useUnsavedSheetGuard: ({ onClose }: { onClose: () => void }) => ({ requestClose: onClose }),
}));
vi.mock('../../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => app.account,
  isAuthCredentialGenerationCurrent: (generation: number) => generation === app.account,
}));
vi.mock('../../../lib/connectivity/use-connectivity', () => ({
  useConnectivity: () => ({ effectiveOffline: false }),
}));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: () => {} }));
vi.mock('../../../lib/user-blocks/user-block-requests', () => server);
vi.mock('../../../lib/user-reports/climber-report-requests', () => server);
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: true }) }));
vi.mock('../../../providers/dialog-provider', () => ({
  useConfirm: () => async () => false,
  useChoose: () => async () => null,
}));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
vi.mock('../../../theme/top-bar', () => ({ topBarFor: () => ({ nativeBarGlyphFrame: 44 }) }));
vi.mock('../../AppMenu', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.AppMenu);
vi.mock('../../Button', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.Button);
vi.mock(
  '../../InsetGroupedList',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.InsetGroupedList,
);
vi.mock('../../ModalSheet', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.ModalSheet);
vi.mock('../../RadioGroup', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.RadioGroup);
vi.mock('../../ShareIconButton', () => ({ ShareIconButton: () => null }));
vi.mock('../../SheetTopBar', async () => (await import('../../../test/sheet-top-bar-stub')).sheetTopBarModule);
vi.mock('../../SwitchRow', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.SwitchRow);
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);
vi.mock('../../tick', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.tick);

import { goneVideos } from '../../../lib/climb-videos/gone-videos';
import { useProfileHeaderActions } from '../../profile/ProfileHeaderActions';

const SAM = { id: 'sam', displayName: 'Sam' };
const BLOCKED = { ...SAM, avatarUrl: null, blockedAt: '2026-12-20T10:00:00.000Z' };
const noLink = { url: undefined } as unknown as Parameters<typeof useProfileHeaderActions>[0]['share'];
/** Long enough for the sheet to load, for an answer to come in, and for the query to tell the page. */
const settled = () =>
  act(async () => {
    await vi.dynamicImportSettled();
    for (let turn = 0; turn < 3; turn += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  });
const tap = async (name: string, role = 'button') => {
  fireEvent.click(screen.getByRole(role, { name }));
  await settled();
};
const text = () => document.body.textContent ?? '';
const isOpen = () => screen.queryByRole('dialog') !== null;

/** The bar and the page of Sam, whose profile can be on its way again after a block. */
function Profile({ profile = SAM }: { profile?: typeof SAM | undefined }) {
  const { headerRight, sheet } = useProfileHeaderActions({ profile, viewerId: 'me', share: noLink });
  return (
    <>
      {headerRight?.()}
      {sheet}
    </>
  );
}
async function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const page = () => (
    <QueryClientProvider client={client}>
      <Profile />
    </QueryClientProvider>
  );
  const view = render(page());
  await settled();
  const again = async () => {
    view.rerender(page());
    await settled();
  };
  return { again };
}

beforeEach(() => {
  vi.resetAllMocks();
  app.account = 1;
  server.blockedUsers.mockResolvedValue([]);
  server.blockUser.mockResolvedValue(true);
  server.reportClimber.mockResolvedValue(true);
  goneVideos.clear();
});
afterEach(cleanup);

describe('Report on a profile', () => {
  it('sends what is wrong, and changes nothing on the page', async () => {
    await show();
    await tap('Report Sam');
    expect(server.reportClimber).not.toHaveBeenCalled();
    await tap("A name or picture that isn't OK", 'radio');
    await tap('Send');
    expect(server.reportClimber.mock.calls).toEqual([['sam', 'NAME_OR_PICTURE', null]]);
    expect(text()).toContain("Thanks. We'll look into it.");
    await tap('Done');
    expect([isOpen(), server.blockUser.mock.calls.length]).toEqual([false, 0]);
    expect(screen.getByRole('button', { name: 'Block Sam' })).toBeDefined();
  });

  it('blocks them with it, and still says so once the page is about the block', async () => {
    await show();
    await tap('Report Sam');
    await tap('Pretending to be someone else', 'radio');
    await tap('Also block Sam', 'switch');
    server.blockedUsers.mockResolvedValue([BLOCKED]);
    await tap('Send');
    expect(screen.getByRole('button', { name: 'Unblock Sam' })).toBeDefined();
    expect(text()).toContain("Thanks. We'll look into it. Sam is blocked.");
    await tap('Done');
    expect(isOpen()).toBe(false);
  });

  it('has no block in it for somebody they block already', async () => {
    server.blockedUsers.mockResolvedValue([BLOCKED]);
    await show();
    await tap('Report Sam');
    expect(isOpen()).toBe(true);
    expect(screen.queryByRole('switch')).toBeNull();
    expect(text()).toContain('Sam won’t know it was you.');
    await tap('Bullying or threats', 'radio');
    await tap('Send');
    expect(server.reportClimber.mock.calls).toEqual([['sam', 'BULLYING', null]]);
  });

  it('goes with the account that opened it, and starts empty for the next one', async () => {
    server.reportClimber.mockRejectedValue(new Error('offline'));
    const { again } = await show();
    await tap('Report Sam');
    await tap('Bullying or threats', 'radio');
    await tap('Send');
    expect(text()).toContain('Your report didn’t go through.');
    app.account = 2;
    await again();
    expect(isOpen()).toBe(false);
    await tap('Report Sam');
    expect(isOpen()).toBe(true);
    expect(text()).not.toContain('Your report didn’t go through.');
  });

  it('thanks nobody for a report that the account before them sent', async () => {
    let arrive = (_isSent: boolean) => {};
    server.reportClimber.mockReturnValue(new Promise<boolean>((resolve) => (arrive = resolve)));
    const { again } = await show();
    await tap('Report Sam');
    await tap('Bullying or threats', 'radio');
    await tap('Send');
    app.account = 2;
    await again();
    await tap('Report Sam');
    await tap('Pretending to be someone else', 'radio');
    arrive(true);
    await settled();
    expect(text()).not.toContain('Thanks.');
    server.reportClimber.mockResolvedValue(true);
    await tap('Send');
    expect(server.reportClimber.mock.calls.map(([, reason]) => reason)).toEqual(['BULLYING', 'PRETENDING']);
    expect(text()).toContain("Thanks. We'll look into it.");
  });
});
