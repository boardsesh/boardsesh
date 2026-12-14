// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';

vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => createElement('div', {}, children),
  ScrollView: ({ children }: { children?: ReactNode }) => createElement('div', {}, children),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles, hairlineWidth: 1 },
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    // Interpolates `{{name}}` like the real `t`, so assertions on toasts and
    // labels match the string a tester actually reads.
    t: (key: string, values?: Record<string, unknown>) => {
      const template =
        {
          'actions.close': 'Close',
          'userDrawer.qa.pick': 'Test a PR preview',
          'qa.shared.backOnProduction': 'Back on production at the next update',
          'qa.shared.leaveFailed': 'Could not switch off this preview — try again',
          'qa.brief.screenTitle': 'What to test',
          'qa.brief.startLabel': 'Start testing',
          'qa.brief.finishLabel': 'Finish testing',
          'qa.brief.githubLabel': 'Open on GitHub',
          'qa.brief.leaveLabel': 'Leave preview',
          'qa.brief.noPlanText': 'No test plan on this PR yet — open it on GitHub and use your judgement.',
          'qa.brief.unknownPr': 'PR #{{prNumber}} is closed or unknown. Nothing here to test.',
          'qa.brief.onProductionTitle': "You're on production",
          'qa.brief.onProductionBody': 'Pick a PR preview to start testing one.',
          'qa.brief.riskLabel': 'Risk {{risk}}/5',
        }[key] ?? key;
      return template.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values?.[name] ?? ''));
    },
  }),
}));

const routerMock = vi.hoisted(() => ({ back: vi.fn(), replace: vi.fn() }));
vi.mock('expo-router', () => ({
  router: routerMock,
  Redirect: ({ href }: { href: string }) => createElement('div', { 'data-redirect': href }),
}));

vi.mock('../../ActivityIndicator', () => ({ ActivityIndicator: () => createElement('div', { 'data-spinner': '1' }) }));
vi.mock('../../Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('span', {}, children),
}));
// Close leading and Start testing trailing in the top bar; the rest are list rows.
type BarAction = { label?: string; kind: string; onPress: () => void };
vi.mock('../../SheetTopBar', () => ({
  SheetTopBar: ({ leading, trailing }: { leading?: BarAction; trailing?: BarAction }) =>
    createElement(
      'header',
      {},
      leading ? createElement('button', { onClick: leading.onPress, 'data-slot': 'leading' }, 'Close') : null,
      trailing ? createElement('button', { onClick: trailing.onPress, 'data-slot': 'trailing' }, trailing.label) : null,
    ),
}));
vi.mock('../../InsetGroupedList', () => ({
  InsetGroupedList: ({ children }: { children?: ReactNode }) => createElement('div', { 'data-list': '1' }, children),
}));
vi.mock('../../InsetGroupedActionRow', () => ({
  InsetGroupedActionRow: ({
    label,
    onPress,
    disabled,
    loading,
  }: {
    label: string;
    onPress: () => void;
    disabled?: boolean;
    loading?: boolean;
  }) => createElement('button', { onClick: onPress, disabled: Boolean(disabled || loading), 'data-row': label }, label),
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({
    systemColors: { groupedBackground: '#fff', elevatedSurface: '#fafafa', secondaryLabel: '#888' },
    brandColors: { onPrimary: '#fff', success: '#0a0', warning: '#fa0', error: '#a00' },
  }),
}));
const showToast = vi.hoisted(() => vi.fn());
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => ({ showToast }) }));
vi.mock('../../../theme/tokens', () => ({
  spacing: { 1: 4, 2: 8, 3: 12, 4: 16 },
  borderRadius: { lg: 12, full: 9999 },
}));
const openExternalUrl = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/open-url', () => ({ openExternalUrl }));
const trackMock = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/analytics', () => ({ track: trackMock }));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: vi.fn() }));
const profileState = vi.hoisted(() => ({ id: 'user-1' as string | undefined, isTester: true }));
vi.mock('../../../lib/graphql/hooks', () => ({
  useProfile: () => ({
    data: profileState.id === undefined ? undefined : { id: profileState.id, isTester: profileState.isTester },
    isLoading: false,
  }),
}));

const presentQaVerdict = vi.hoisted(() => vi.fn());
vi.mock('../../user-drawer/UserDrawerProvider', () => ({ useUserDrawer: () => ({ presentQaVerdict }) }));

const qa = vi.hoisted(() => ({
  runningPrNumber: 4792 as number | null,
  surfingAvailable: true,
  surfToProduction: vi.fn(),
}));
vi.mock('../../../lib/qa/qa-surf', () => ({
  qaSurfingAvailable: () => qa.surfingAvailable,
  readRunningPrNumber: () => qa.runningPrNumber,
  surfToProduction: qa.surfToProduction,
}));

// Membership of "Get updates early", and what leaving a preview does for a
// member, are covered where they live (use-early-updates, early-updates,
// ota-track-sequences). Here only what the screen does with the answer matters,
// so `returnToOwnTrack` keeps its contract: production for everyone else, a
// no-reload switch to early updates for a member.
const earlyUpdates = vi.hoisted(() => ({
  member: false,
  joinEarlyUpdates: vi.fn(),
  noteBranchSurfingOff: vi.fn(),
}));
vi.mock('../../../lib/qa/use-early-updates', () => ({ useEarlyUpdatesMember: () => earlyUpdates.member }));
vi.mock('../../../lib/qa/early-updates', () => ({
  returnToOwnTrack: async (member: boolean) => (member ? earlyUpdates.joinEarlyUpdates() : qa.surfToProduction()),
  noteBranchSurfingOff: earlyUpdates.noteBranchSurfingOff,
}));

const previews = vi.hoisted(() => ({ data: [] as unknown[], isPending: false }));
vi.mock('../../../lib/qa/use-qa-previews', () => ({
  useQaPreviews: () => ({ data: previews.data, isPending: previews.isPending }),
}));

import { QaBriefScreen } from '../QaBriefScreen';

function preview(overrides: Record<string, unknown> = {}) {
  return {
    prNumber: 4792,
    branch: 'pr-4792',
    title: 'Ask testers to try a PR preview',
    url: 'https://github.com/boardsesh/boardsesh/pull/4792',
    author: 'marco',
    isDraft: false,
    headSha: 'sha',
    headCommittedAt: null,
    updatedAt: '2026-08-26T10:00:00.000Z',
    risk: 3,
    riskReason: 'Touches the launch path',
    testPlan: null,
    testPlanSteps: [],
    myLatestVerdict: null,
    ...overrides,
  };
}

beforeEach(() => {
  routerMock.back.mockClear();
  routerMock.replace.mockClear();
  showToast.mockClear();
  trackMock.mockClear();
  openExternalUrl.mockClear();
  presentQaVerdict.mockClear();
  previews.data = [preview()];
  previews.isPending = false;
  qa.runningPrNumber = 4792;
  qa.surfingAvailable = true;
  qa.surfToProduction.mockReset().mockResolvedValue('nothing-to-load');
  earlyUpdates.member = false;
  earlyUpdates.joinEarlyUpdates.mockReset().mockResolvedValue('early-updates-next-launch');
  earlyUpdates.noteBranchSurfingOff.mockReset().mockResolvedValue(undefined);
  profileState.id = 'user-1';
  profileState.isTester = true;
});

describe('QaBriefScreen', () => {
  // The tester-only route guard is gone: anyone who surfed onto a pr-<n> bundle
  // can read what it is meant to do. A redirect here used to be the only way a
  // non-tester learned the screen existed at all.
  it('shows the brief to a non-tester instead of redirecting them out', () => {
    profileState.isTester = false;
    render(<QaBriefScreen />);

    expect(screen.getByText('What to test · #4792')).toBeTruthy();
  });

  it('still renders for a signed-out reader, minus the PR metadata', () => {
    // `qaPreviews` needs an account, so the query is skipped rather than sent to
    // be rejected — the screen falls back to the branch it can read locally.
    profileState.id = undefined;
    previews.data = [];
    render(<QaBriefScreen />);

    expect(screen.getByText('What to test · #4792')).toBeTruthy();
  });

  it('shows the PR and its numbered test plan', () => {
    previews.data = [preview({ testPlanSteps: ['Open the Climbs tab', 'Relaunch the app'] })];
    render(<QaBriefScreen />);

    expect(screen.getByText('Ask testers to try a PR preview')).toBeTruthy();
    expect(screen.getByText('What to test · #4792')).toBeTruthy();
    expect(screen.getByText('Open the Climbs tab')).toBeTruthy();
    expect(screen.getByText('Risk 3/5')).toBeTruthy();
  });

  it('keys plan steps by position, so a repeated step is still a valid list', () => {
    // "Relaunch the app" twice is a normal test plan. Keyed on the text, that is
    // two children with the same key: React shouts about it and its reconciler
    // stops being able to tell the rows apart on an update.
    previews.data = [preview({ testPlanSteps: ['Relaunch the app', 'Relaunch the app'] })];
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(<QaBriefScreen />);

    expect(screen.getAllByText('Relaunch the app')).toHaveLength(2);
    expect(screen.getByText('1.')).toBeTruthy();
    expect(screen.getByText('2.')).toBeTruthy();
    expect(consoleError.mock.calls.map((call) => String(call[0])).join('\n')).not.toContain('same key');
    consoleError.mockRestore();
  });

  it('degrades to a usable screen when the PR has no plan', () => {
    render(<QaBriefScreen />);

    expect(screen.getByText('No test plan on this PR yet — open it on GitHub and use your judgement.')).toBeTruthy();
    expect(screen.getByText('Open on GitHub')).toBeTruthy();
  });

  it('says so when the backend knows nothing about the running branch', () => {
    previews.data = [];
    render(<QaBriefScreen />);

    expect(screen.getByText('PR #4792 is closed or unknown. Nothing here to test.')).toBeTruthy();
  });

  it('opens the verdict sheet only after this modal route is gone', () => {
    // The sheet lives at the drawer provider's root and presents off the ROOT
    // view controller (#3211), so it can only present once this route's own
    // controller has been torn down.
    const rafSpy = vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((callback) => {
      callback(0);
      return 0;
    });
    const { unmount } = render(<QaBriefScreen />);

    fireEvent.click(screen.getByText('Finish testing'));
    expect(routerMock.back).toHaveBeenCalled();
    expect(presentQaVerdict).not.toHaveBeenCalled();

    unmount();
    expect(presentQaVerdict).toHaveBeenCalledTimes(1);
    rafSpy.mockRestore();
  });

  it('clears the pin and says when nothing newer was there to load', async () => {
    render(<QaBriefScreen />);

    fireEvent.click(screen.getByText('Leave preview'));

    expect(trackMock).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(showToast).toHaveBeenCalledWith('Back on production at the next update', 'info'));
    expect(trackMock).toHaveBeenCalledExactlyOnceWith('QA Preview Left', { prNumber: 4792 });
  });

  it('does not count a leave while the return is still pending', async () => {
    let settleReturn!: (outcome: string) => void;
    qa.surfToProduction.mockReturnValueOnce(
      new Promise<string>((resolve) => {
        settleReturn = resolve;
      }),
    );
    render(<QaBriefScreen />);

    fireEvent.click(screen.getByText('Leave preview'));
    await vi.waitFor(() => expect(qa.surfToProduction).toHaveBeenCalledOnce());
    expect(trackMock).not.toHaveBeenCalled();

    settleReturn('nothing-to-load');
    await vi.waitFor(() => expect(trackMock).toHaveBeenCalledExactlyOnceWith('QA Preview Left', { prNumber: 4792 }));
  });

  it('counts a refused production return only as a surf failure', async () => {
    const reason = 'No safe production update is available; the preview pin is still active.';
    qa.surfToProduction.mockRejectedValueOnce(new Error(reason));
    render(<QaBriefScreen />);

    fireEvent.click(screen.getByText('Leave preview'));

    await vi.waitFor(() =>
      expect(showToast).toHaveBeenCalledWith('Could not switch off this preview — try again', 'error'),
    );
    expect(trackMock).toHaveBeenCalledExactlyOnceWith('QA Surf Failed', { prNumber: null, reason });
  });

  it('puts an early-updates member back on early updates, not on production', async () => {
    earlyUpdates.member = true;
    render(<QaBriefScreen />);

    fireEvent.click(screen.getByText('Leave preview'));

    await vi.waitFor(() => expect(showToast).toHaveBeenCalledWith('qa.shared.backOnEarlyUpdates', 'info'));
    expect(trackMock).toHaveBeenCalledExactlyOnceWith('QA Preview Left', { prNumber: 4792 });
    expect(earlyUpdates.joinEarlyUpdates).toHaveBeenCalledOnce();
    expect(qa.surfToProduction).not.toHaveBeenCalled();
  });

  it('keeps a member on the preview, and says so, when the switch cannot be made', async () => {
    earlyUpdates.member = true;
    earlyUpdates.joinEarlyUpdates.mockRejectedValue(new Error('offline'));
    render(<QaBriefScreen />);

    fireEvent.click(screen.getByText('Leave preview'));

    await vi.waitFor(() =>
      expect(showToast).toHaveBeenCalledWith('Could not switch off this preview — try again', 'error'),
    );
  });

  it('leaves the button busy while the app reloads onto the other bundle', async () => {
    // Re-arming it would offer a second surf to a screen that is being torn down.
    qa.surfToProduction.mockResolvedValue('reloading');
    render(<QaBriefScreen />);

    fireEvent.click(screen.getByText('Leave preview'));
    await vi.waitFor(() => expect(qa.surfToProduction).toHaveBeenCalledOnce());
    await Promise.resolve();

    fireEvent.click(screen.getByText('Leave preview'));
    expect(qa.surfToProduction).toHaveBeenCalledOnce();
    expect(showToast).not.toHaveBeenCalled();
  });

  it('blames the pin, not the verdict, when the surf back throws', async () => {
    qa.surfToProduction.mockRejectedValue(new Error('Could not reach the update server (502).'));
    render(<QaBriefScreen />);

    fireEvent.click(screen.getByText('Leave preview'));

    await vi.waitFor(() =>
      expect(showToast).toHaveBeenCalledWith('Could not switch off this preview — try again', 'error'),
    );
    expect(trackMock).toHaveBeenCalledExactlyOnceWith('QA Surf Failed', {
      prNumber: null,
      reason: 'Could not reach the update server (502).',
    });
  });

  it('sends a tester on production to the picker instead', () => {
    qa.runningPrNumber = null;
    render(<QaBriefScreen />);

    expect(screen.getByText("You're on production")).toBeTruthy();
    fireEvent.click(screen.getByText('Test a PR preview'));
    expect(routerMock.replace).toHaveBeenCalledWith('/qa/pick');
  });

  it('disables leaving on a build that cannot surf', () => {
    qa.surfingAvailable = false;
    render(<QaBriefScreen />);

    expect((screen.getByText('Leave preview') as HTMLButtonElement).disabled).toBe(true);
  });

  it('puts Start testing in the top bar and the other actions in rows', () => {
    const { container } = render(<QaBriefScreen />);

    expect(container.querySelector('[data-slot="trailing"]')?.textContent).toBe('Start testing');
    expect(container.querySelector('[data-slot="leading"]')).not.toBeNull();
    expect([...container.querySelectorAll('[data-row]')].map((row) => row.textContent)).toEqual(
      expect.arrayContaining(['Finish testing', 'Leave preview']),
    );
    fireEvent.click(screen.getByText('Start testing'));
    expect(routerMock.back).toHaveBeenCalled();
  });
});
