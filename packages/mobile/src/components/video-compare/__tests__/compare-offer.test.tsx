// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Climb } from '@boardsesh/shared-schema';
import type { SavedComparison } from '../use-comparisons';

const { phone } = vi.hoisted(() => ({
  phone: {
    flag: true as boolean | undefined,
    wanted: true,
    signedIn: true,
    capable: true,
    saved: [] as SavedComparison[] | null,
    logbook: [] as { climb_uuid: string; climbed_at: string }[],
    picking: false,
    picks: 0,
    pushed: [] as unknown[],
    tracked: [] as unknown[],
  },
}));
vi.mock('react-native', () => ({ View: ({ children }: { children?: ReactNode }) => <div>{children}</div> }));
vi.mock('expo-router', () => ({ router: { push: (to: unknown) => phone.pushed.push(to) } }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) => (values ? `${key} ${Object.values(values).join(' ')}` : key),
  }),
}));
vi.mock('@boardsesh/board-react', () => ({ useLogbook: () => ({ logbook: phone.logbook, isLoading: false }) }));
vi.mock('../../../hooks/use-current-user-id', () => ({ useStoredUserId: () => ({ userId: 'me', isLoading: false }) }));
vi.mock('../../../lib/analytics', () => ({
  track: (name: string, properties: unknown) => phone.tracked.push([name, properties]),
}));
vi.mock('../../../lib/clock', () => ({ nowMs: () => Date.UTC(2026, 11, 24, 12) }));
vi.mock('../../../lib/video-compare/can-compare', () => ({
  get canCompareVideos() {
    return phone.capable;
  },
}));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: phone.signedIn }) }));
vi.mock('../../../providers/feature-flags-provider', () => ({
  useFeatureFlag: (name: string) => (name === 'compare-tries' ? phone.flag : undefined),
}));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));
vi.mock('../../../settings', () => ({ useSetting: () => [phone.wanted, () => {}] }));
vi.mock('../../Text', () => ({ Text: ({ children }: { children?: ReactNode }) => <span>{children}</span> }));
vi.mock('../../CardActionRow', () => ({
  CardActionRow: ({
    leading,
    primary,
  }: {
    leading: ReactNode;
    primary: { title: string; onPress: () => void; loading: boolean };
  }) => (
    <div>
      {leading}
      <button onClick={primary.onPress} disabled={primary.loading}>
        {primary.title}
      </button>
    </div>
  ),
}));
vi.mock('../use-compare-tries', () => ({
  useCompareTries: () => ({
    picking: phone.picking,
    pick: async () => {
      phone.picks += 1;
    },
  }),
}));
vi.mock('../use-comparisons', () => ({ useComparisons: () => phone.saved }));

import { comparison } from '../../../lib/video-compare/__tests__/comparison-fixture';
import { CompareOffer } from '../CompareOffer';

const climb = { uuid: 'abc', name: 'Proud Mary', difficulty: '6c/V5' } as Climb;
const logged = (at: string, uuid = 'abc') => ({ climb_uuid: uuid, climbed_at: at });
const show = () => render(<CompareOffer climb={climb} boardName="kilter" angle={40} style={null} />);
const button = () => screen.queryByRole('button', { name: 'offer.compare' });

beforeEach(() => {
  Object.assign(phone, {
    flag: true,
    wanted: true,
    signedIn: true,
    capable: true,
    saved: [],
    logbook: [logged('2026-12-23 18:00:00')],
    picking: false,
    picks: 0,
    pushed: [],
    tracked: [],
  });
});
afterEach(cleanup);

describe('CompareOffer', () => {
  it('offers to compare tries on a climb logged this week', () => {
    show();
    expect(screen.getByText('offer.filmed')).toBeTruthy();
    fireEvent.click(screen.getByText('offer.compare'));
    expect(phone.picks).toBe(1);
    // Counted once the videos are picked, not on the way there.
    expect(phone.tracked).toEqual([]);
  });

  it('stays away from a climb logged longer ago, or not at all', () => {
    phone.logbook = [logged('2026-12-10 18:00:00'), logged('2026-12-23 18:00:00', 'other')];
    show();
    expect(button()).toBeNull();
  });

  it('opens the pair that is on the phone, however long ago it was logged', () => {
    phone.logbook = [];
    phone.saved = [{ comparison: comparison(), playable: true }];
    show();
    expect(screen.getByText('lineUp.onMoves 1')).toBeTruthy();
    fireEvent.click(screen.getByText('offer.compare'));
    expect(phone.picks).toBe(0);
    expect(phone.pushed).toEqual([{ pathname: '/compare', params: { id: 'one' } }]);
    expect(phone.tracked).toEqual([
      ['Compare Opened', { surface: 'logbook', source: 'saved', mode: 'split', moves: 1 }],
    ]);
  });

  it('goes by this climb on this board, and by videos that are still there', () => {
    const { climb: compared } = comparison();
    phone.saved = [
      { comparison: comparison({ climb: { ...compared, uuid: 'other' } }), playable: true },
      { comparison: comparison({ climb: { ...compared, boardName: 'tension' } }), playable: true },
      { comparison: comparison(), playable: false },
    ];
    show();
    fireEvent.click(screen.getByText('offer.compare'));
    expect([phone.picks, phone.pushed]).toEqual([1, []]);
  });

  it('says it is busy while the videos are on their way', () => {
    phone.picking = true;
    phone.logbook = [];
    show();
    expect(screen.getByText('offer.getting')).toBeTruthy();
    expect(button()?.hasAttribute('disabled')).toBe(true);
  });

  it('waits for the phone to say what it has, so the row does not change under a finger', () => {
    phone.saved = null;
    show();
    expect(button()).toBeNull();
  });

  it.each([
    ['the flag is off', { flag: false }],
    ['the flag is not known yet', { flag: undefined }],
    ['the climber turned it off', { wanted: false }],
    ['nobody is signed in', { signedIn: false }],
    ['this app has no video player', { capable: false }],
  ])('is not there when %s', (_reason, changes) => {
    Object.assign(phone, changes);
    show();
    expect(button()).toBeNull();
  });
});
