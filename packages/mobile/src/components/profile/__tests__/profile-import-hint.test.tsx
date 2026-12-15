// @vitest-environment jsdom
// The Profile's import hint is Progress's "Sent on {Brand} before Boardsesh?"
// card: for the same phone, flag and accounts the two show the same board or
// both hide, one ✕ hides both, and the Profile sends its `Import Hint` events.
import { boardTypeLabel } from '@boardsesh/board-constants';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { ProfileBoardCount, RawLayoutPercentage } from '@boardsesh/profile-stats';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type MoonBoardStatus = { linked: boolean; import: unknown; importOpen: boolean };

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  flags: {} as Record<string, unknown>,
  credentials: [] as { boardType: string }[] | undefined,
  credentialsAskedWith: [] as boolean[],
  moonBoard: undefined as MoonBoardStatus | undefined,
  activeBoard: undefined as { boardType: string } | undefined,
  seenTip: vi.fn((_key: string) => Promise.resolve(false)),
  dismiss: vi.fn(() => Promise.resolve()),
  tracked: [] as Array<[string, Record<string, unknown> | undefined]>,
}));

vi.mock('expo-router', () => ({ router: { push: mocks.push } }));
vi.mock('../../../lib/error-reporting', () => ({ reportError: vi.fn() }));
vi.mock('../../../lib/analytics', () => ({
  track: (name: string, properties?: Record<string, unknown>) => {
    mocks.tracked.push([name, properties]);
  },
  // The consent-gated send that also says it took the event (a card's `shown`).
  capture: (name: string, properties?: Record<string, unknown>) => {
    mocks.tracked.push([name, properties]);
    return true;
  },
}));
vi.mock('../../../providers/feature-flags-provider', () => ({ useFeatureFlag: (key: string) => mocks.flags[key] }));
vi.mock('../../../lib/integrations/use-board-account-credentials', () => ({
  useBoardAccountCredentials: (enabled: boolean) => {
    mocks.credentialsAskedWith.push(enabled);
    return { data: mocks.credentials };
  },
}));
vi.mock('../../../lib/moonboard-import/use-moonboard-import-status', () => ({
  useMoonBoardImportStatus: () => ({ data: mocks.moonBoard }),
}));
vi.mock('../../../lib/graphql/use-active-board', () => ({ useActiveBoard: () => ({ data: mocks.activeBoard }) }));
vi.mock('../../../lib/onboarding/onboarding-storage', () => ({
  dismissLogbookImportCard: mocks.dismiss,
  hasSeenTip: mocks.seenTip,
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: { boardName?: string }) => (opts?.boardName != null ? `${key}:${opts.boardName}` : key),
  }),
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: { secondaryLabel: '#888', tertiaryLabel: '#aaa' } }),
}));
vi.mock('../../../theme/tokens', () => ({ spacing: { 2: 8, 3: 12, 4: 16 } }));
type ElementProps = { children?: ReactNode; testID?: string };
vi.mock('react-native', () => ({
  View: ({ children, testID }: ElementProps) => createElement('div', { 'data-testid': testID }, children),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
}));
vi.mock('../../Text', () => ({ Text: ({ children }: ElementProps) => createElement('span', {}, children) }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../Card', () => ({ Card: ({ children }: ElementProps) => createElement('div', {}, children) }));
vi.mock('../../ChromeIconButton', () => ({
  ChromeIconButton: ({ onPress, testID }: { onPress: () => void; testID?: string }) =>
    createElement('button', { 'data-testid': testID, onClick: onPress }),
}));
vi.mock('../../boards/BoardThumbnail', () => ({ BoardThumbnail: () => null, BoardThumbnailView: () => null }));

import { LogbookImportCard } from '../../you/LogbookImportCard';
import { useProfileImportHint } from '../use-profile-import-hint';

const OPEN_MOONBOARD: MoonBoardStatus = { linked: false, import: null, importOpen: true };

/** Progress's lifetime layouts and the Profile's scope boards for the same climber. */
function boardsOn(main: string): { layouts: RawLayoutPercentage[]; boards: ProfileBoardCount[] } {
  const counts = [
    { boardType: 'tension', count: 2 },
    { boardType: main, count: 4 },
  ];
  return {
    layouts: counts.map(({ boardType, count }, index) => ({
      boardType,
      count,
      layoutKey: `${boardType}-${index}`,
      layoutId: index,
      displayName: boardType,
      grades: {},
      percentage: 50,
      hardestSend: null,
    })),
    boards: counts.map(({ boardType, count }, index) => ({ boardType, layoutId: index, sends: count, ticks: count })),
  };
}

function ProfileHint({ boards, hasImportedTicks }: { boards: ProfileBoardCount[]; hasImportedTicks: boolean | null }) {
  const { importHint, onImport, onDismiss } = useProfileImportHint({ mode: 'self', hasImportedTicks, boards });
  return importHint ? (
    <div data-testid="profile-hint">
      {importHint.boardType}
      <button data-testid="profile-hint-open" onClick={onImport} />
      <button data-testid="profile-hint-dismiss" onClick={onDismiss} />
    </div>
  ) : null;
}

/** Both surfaces on one screen, as when a Progress page is pushed over the Profile tab. */
function renderBoth(main = 'kilter', hasImportedTicks: boolean | null = false) {
  const { layouts, boards } = boardsOn(main);
  return render(
    <>
      <LogbookImportCard viewerIsOwner layouts={layouts} />
      <ProfileHint boards={boards} hasImportedTicks={hasImportedTicks} />
    </>,
  );
}

const progressCard = (root: HTMLElement) => root.querySelector('[data-testid="logbook-import-card"]');
const profileHint = (root: HTMLElement) => root.querySelector('[data-testid="profile-hint"]');

beforeEach(() => {
  mocks.push.mockReset();
  mocks.seenTip.mockReset().mockResolvedValue(false);
  mocks.dismiss.mockReset().mockResolvedValue(undefined);
  mocks.flags = { 'logbook-import-onboarding': true };
  mocks.credentials = [];
  mocks.credentialsAskedWith = [];
  mocks.moonBoard = OPEN_MOONBOARD;
  mocks.activeBoard = { boardType: 'tension' };
  mocks.tracked = [];
});

afterEach(() => {
  cleanup();
});

describe('Profile import hint and Progress card agree', () => {
  it.each<[string, () => void, string, string | null]>([
    ['nothing brought over', () => {}, 'kilter', 'kilter'],
    ['a MoonBoard main board', () => {}, 'moonboard', 'moonboard'],
    ['the flag off', () => (mocks.flags = {}), 'kilter', null],
    ['a linked board account', () => (mocks.credentials = [{ boardType: 'tension' }]), 'kilter', null],
    ['linked accounts unread', () => (mocks.credentials = undefined), 'kilter', null],
    ['MoonBoard linked', () => (mocks.moonBoard = { ...OPEN_MOONBOARD, linked: true }), 'kilter', null],
    [
      'a MoonBoard import',
      () => (mocks.moonBoard = { ...OPEN_MOONBOARD, import: { status: 'complete' } }),
      'kilter',
      null,
    ],
    ['MoonBoard status unread', () => (mocks.moonBoard = undefined), 'kilter', null],
    ['MoonBoard imports closed', () => (mocks.moonBoard = { ...OPEN_MOONBOARD, importOpen: false }), 'moonboard', null],
    ['a main board with no import path', () => {}, 'woods', null],
    ['closed before on this phone', () => mocks.seenTip.mockResolvedValue(true), 'kilter', null],
  ])('with %s', async (_case, arrange, main, offered) => {
    arrange();
    const { container } = renderBoth(main);
    await act(async () => {});

    expect(profileHint(container)?.textContent ?? null).toBe(offered);
    const progressTitle = progressCard(container)?.querySelector('span')?.textContent ?? null;
    expect(progressTitle).toBe(offered === null ? null : `mobile.logbookImport.title:${boardTypeLabel(offered)}`);
  });

  it('hides on the Profile, and only there, once the summary says something was imported', async () => {
    const { container } = renderBoth('kilter', true);
    await act(async () => {});

    expect(progressCard(container)).not.toBeNull();
    expect(profileHint(container)).toBeNull();
  });

  it.each(['progress', 'profile'])('closes on both surfaces from the ✕ on %s', async (surface) => {
    const { container, getByTestId } = renderBoth();
    await waitFor(() => expect(profileHint(container)).not.toBeNull());
    expect(progressCard(container)).not.toBeNull();

    fireEvent.click(getByTestId(surface === 'progress' ? 'logbook-import-card-dismiss' : 'profile-hint-dismiss'));

    expect(progressCard(container)).toBeNull();
    expect(profileHint(container)).toBeNull();
    expect(mocks.dismiss).toHaveBeenCalledOnce();
  });

  it('stays closed on a surface whose stored read was still in flight at the ✕', async () => {
    const { boards, layouts } = boardsOn('kilter');
    const { container, getByTestId, rerender } = render(<LogbookImportCard viewerIsOwner layouts={layouts} />);
    await waitFor(() => expect(progressCard(container)).not.toBeNull());

    // The Profile mounts and starts its read; the ✕ on Progress lands before it answers.
    let answer: (seen: boolean) => void = () => {};
    mocks.seenTip.mockReturnValue(
      new Promise<boolean>((resolve) => {
        answer = resolve;
      }),
    );
    rerender(
      <>
        <LogbookImportCard viewerIsOwner layouts={layouts} />
        <ProfileHint boards={boards} hasImportedTicks={false} />
      </>,
    );
    fireEvent.click(getByTestId('logbook-import-card-dismiss'));
    await act(async () => {
      answer(false);
    });

    expect(progressCard(container)).toBeNull();
    expect(profileHint(container)).toBeNull();
  });
});

describe('Import Hint', () => {
  it('sends shown once, then opened and dismissed, and opens the import on the offered board', async () => {
    const { boards } = boardsOn('kilter');
    const { container, getByTestId, rerender } = render(<ProfileHint boards={boards} hasImportedTicks={false} />);
    await waitFor(() => expect(profileHint(container)).not.toBeNull());
    rerender(<ProfileHint boards={[...boards]} hasImportedTicks={false} />);

    fireEvent.click(getByTestId('profile-hint-open'));
    expect(mocks.push).toHaveBeenCalledExactlyOnceWith({
      pathname: '/import-logbook',
      params: { board: 'kilter', entry: 'profile_card' },
    });
    fireEvent.click(getByTestId('profile-hint-dismiss'));

    expect(profileHint(container)).toBeNull();
    expect(mocks.tracked).toEqual([
      ['Import Hint', { action: 'shown' }],
      ['Import Hint', { action: 'opened' }],
      ['Import Hint', { action: 'dismissed' }],
    ]);
  });

  it('asks nothing, and sends nothing, while the summary loads or once something was imported', async () => {
    const { boards } = boardsOn('kilter');
    const { rerender } = render(<ProfileHint boards={boards} hasImportedTicks={null} />);
    rerender(<ProfileHint boards={boards} hasImportedTicks />);
    await act(async () => {});

    expect(mocks.credentialsAskedWith.every((enabled) => !enabled)).toBe(true);
    expect(mocks.seenTip).not.toHaveBeenCalled();
    expect(mocks.tracked).toEqual([]);
  });
});
