// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Climb } from '@boardsesh/shared-schema';
import type { Comparison } from '../../../lib/video-compare/comparison';
import type { SavedComparison } from '../use-comparisons';

const { phone } = vi.hoisted(() => ({
  phone: {
    on: true as boolean | undefined,
    wanted: true,
    saved: [] as SavedComparison[] | null,
    logbook: [] as { climb_uuid: string; climbed_at: string }[],
    picking: false,
    picks: 0,
    pushed: [] as unknown[],
    tracked: [] as unknown[],
  },
}));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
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
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));
vi.mock('../../../settings', () => ({ useSetting: () => [phone.wanted, () => {}] }));
vi.mock('../../Text', () => ({ Text: ({ children }: { children?: ReactNode }) => <span>{children}</span> }));
vi.mock('../../CardActionRow', () => ({
  CardActionRow: ({
    leading,
    primary,
  }: {
    leading: ReactNode;
    primary: { title: string; onPress: () => void; loading: boolean; accessibilityLabel?: string };
  }) => (
    <div>
      {leading}
      <button onClick={primary.onPress} disabled={primary.loading} aria-label={primary.accessibilityLabel}>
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
vi.mock('../use-compare-tries-on', () => ({ useCompareTriesOn: () => phone.on }));
vi.mock('../use-comparisons', () => ({ useComparisons: () => phone.saved }));

import { comparison } from '../../../lib/video-compare/__tests__/comparison-fixture';
import { CompareOffer } from '../CompareOffer';

const tries = (changes: Partial<Comparison> = {}) => comparison({ other: { kind: 'try' }, ...changes });
const climb = { uuid: 'abc', name: 'Proud Mary', difficulty: '6c/V5' } as Climb;
const logged = (at: string, uuid = 'abc') => ({ climb_uuid: uuid, climbed_at: at });
const show = () => render(<CompareOffer climb={climb} boardName="kilter" angle={40} style={null} />);
const button = (name = 'offer.compare') => screen.queryByRole('button', { name });

beforeEach(() => {
  Object.assign(phone, {
    on: true,
    wanted: true,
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
    phone.saved = [{ comparison: tries(), playable: true }];
    show();
    expect(screen.getByText('lineUp.onMoves 1')).toBeTruthy();
    fireEvent.click(screen.getByText('offer.compare'));
    expect(phone.picks).toBe(0);
    expect(phone.pushed).toEqual([{ pathname: '/compare', params: { id: 'one' } }]);
    expect(phone.tracked).toEqual([
      ['Compare Opened', { surface: 'logbook', source: 'saved', against: 'try', mode: 'split', moves: 1 }],
    ]);
  });

  it('goes by this climb on this board, and by videos that are still there', () => {
    const { climb: compared } = comparison();
    phone.saved = [
      { comparison: tries({ climb: { ...compared, uuid: 'other' } }), playable: true },
      { comparison: tries({ climb: { ...compared, boardName: 'tension' } }), playable: true },
      { comparison: tries(), playable: false },
      // With a reel. That one opens from the reel.
      { comparison: comparison(), playable: true },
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
    // What VoiceOver reads when the picker closes and the focus comes back.
    expect(button('offer.getting')?.hasAttribute('disabled')).toBe(true);
  });

  it('waits for the phone to say what it has, so the row does not change under a finger', () => {
    phone.saved = null;
    show();
    expect(button()).toBeNull();
  });

  it.each([
    ['this climber can not compare videos here', { on: false }],
    ['that is not known yet', { on: undefined }],
    ['the climber turned it off', { wanted: false }],
  ])('is not there when %s', (_reason, changes) => {
    Object.assign(phone, changes);
    show();
    expect(button()).toBeNull();
  });
});
