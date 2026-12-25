// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Climb } from '@boardsesh/shared-schema';
import type { CardActionRowProps } from '../../CardActionRow';
import type { Comparison } from '../../../lib/video-compare/comparison';
import type { VideoPosting } from '../../video-post/video-posting';
import type { SavedComparison } from '../use-comparisons';

const { phone } = vi.hoisted(() => ({
  phone: {
    os: 'ios',
    on: true as boolean | undefined,
    wanted: true,
    saved: [] as SavedComparison[] | null,
    logbook: [] as { climb_uuid: string; climbed_at: string; is_ascent: boolean }[],
    picking: false,
    picks: 0,
    pushed: [] as unknown[],
    tracked: [] as unknown[],
    posting: null as VideoPosting | null,
    posted: [] as unknown[],
  },
}));
vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return phone.os;
    },
  },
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
  CardActionRow: ({ leading, leadingBeside, primary, secondary }: CardActionRowProps) => (
    <div data-testid="row" data-beside={leadingBeside}>
      {leading}
      {[secondary, primary].map((action) =>
        action ? (
          <button
            key={action.title}
            onClick={action.onPress}
            disabled={action.loading || action.disabled}
            aria-label={action.accessibilityLabel}
            data-variant={action.variant}
          >
            {action.title}
          </button>
        ) : null,
      )}
    </div>
  ),
}));
vi.mock('../../video-post/video-posting', () => ({ useVideoPosting: () => phone.posting }));
vi.mock('../../video-post/video-post-target', () => ({
  videoPostTarget: ({ uuid }: Climb, board: unknown, isMirror: boolean) => ({ uuid, board, isMirror }),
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
const logged = (at: string, { uuid = 'abc', isSend = false } = {}) => ({
  climb_uuid: uuid,
  climbed_at: at,
  is_ascent: isSend,
});
const board = { layoutId: 1, sizeId: 10, setIds: '1,20', angle: 40 };
const show = () => render(<CompareOffer climb={climb} boardName="kilter" {...board} isMirrored style={null} />);
const buttons = () => screen.queryAllByRole('button').map((each) => [each.textContent, each.dataset.variant]);
/** Someone who can post a video here. */
const canPost = (picking = false, takesLong = false): VideoPosting => ({
  picking,
  takesLong,
  pick: (target) => void phone.posted.push(target),
  addLink: () => {},
});
const button = (name = 'offer.compare') => screen.queryByRole('button', { name });

beforeEach(() => {
  Object.assign(phone, {
    os: 'ios',
    on: true,
    wanted: true,
    saved: [],
    logbook: [logged('2026-12-23 18:00:00')],
    picking: false,
    picks: 0,
    pushed: [],
    tracked: [],
    posting: null,
    posted: [],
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
    phone.logbook = [logged('2026-12-10 18:00:00'), logged('2026-12-23 18:00:00', { uuid: 'other' })];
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

  it('has nothing about posting for a climber who can not', () => {
    phone.logbook = [logged('2026-12-23 18:00:00', { isSend: true })];
    show();
    expect(screen.getByText('offer.filmed')).toBeTruthy();
    expect(buttons()).toEqual([['offer.compare', 'tonal']]);
  });
});

describe('CompareOffer for a climber who can post a video', () => {
  beforeEach(() => {
    phone.posting = canPost();
  });

  it('puts the likelier one of the two last: the video after a send, the comparison after a try', () => {
    phone.logbook = [logged('2026-12-22 18:00:00'), logged('2026-12-23 18:00:00', { isSend: true })];
    show();
    expect(screen.getByText('offer.filmedIt')).toBeTruthy();
    expect(buttons()).toEqual([
      ['offer.compare', 'text'],
      ['offer.addVideo', 'tonal'],
    ]);
    cleanup();
    // Another go after the send, whatever order the rows come in.
    phone.logbook = [logged('2026-12-24 11:00:00'), logged('2026-12-23 18:00:00', { isSend: true })];
    show();
    expect(buttons()).toEqual([
      ['offer.addVideo', 'text'],
      ['offer.compare', 'tonal'],
    ]);
  });

  it('goes to the picker with this climb, on this board, the way it is shown', () => {
    show();
    fireEvent.click(screen.getByText('offer.addVideo'));
    expect(phone.posted).toEqual([
      { uuid: 'abc', board: { boardName: 'kilter', ...board }, isMirror: true, isFromLog: true },
    ]);
    expect(phone.picks).toBe(0);
  });

  it('opens one picker at a time', () => {
    phone.posting = canPost(true);
    show();
    // The same words as the line, for VoiceOver, which comes back to the button.
    expect(button('post.gettingFromPhotos')?.hasAttribute('disabled')).toBe(true);
    expect(button()?.hasAttribute('disabled')).toBe(true);
    cleanup();
    Object.assign(phone, { posting: canPost(), picking: true });
    show();
    expect(button('offer.addVideo')?.hasAttribute('disabled')).toBe(true);
  });

  it('tells VoiceOver what is going on as well as why it takes long', () => {
    phone.posting = canPost(true, true);
    show();
    expect(button('post.gettingFromPhotos. post.gettingLongFromPhotos')?.hasAttribute('disabled')).toBe(true);
  });

  it.each([
    ['ios', 'post.gettingFromPhotos', 'post.gettingLongFromPhotos'],
    ['android', 'post.getting', 'post.gettingLong'],
  ])('says beside Add video that the picked one is on its way, on %s', (os, first, later) => {
    Object.assign(phone, { os, posting: canPost(true) });
    show();
    const beside = () => screen.getByTestId('row').dataset.beside;
    expect(screen.getByText(first)).toBeTruthy();
    // After a try, Add video is the quieter of the two.
    expect(beside()).toBe('secondary');
    cleanup();
    phone.posting = canPost(true, true);
    phone.logbook = [logged('2026-12-23 18:00:00', { isSend: true })];
    show();
    expect(screen.getByText(later)).toBeTruthy();
    expect(screen.queryByText(first)).toBeNull();
    expect(beside()).toBe('primary');
    cleanup();
    phone.posting = canPost();
    show();
    expect(beside()).toBeUndefined();
  });

  it('says nothing about the picked video in a row without a button for it', () => {
    Object.assign(phone, { logbook: [], posting: canPost(true), saved: [{ comparison: tries(), playable: true }] });
    show();
    expect(screen.getByText('lineUp.onMoves 1')).toBeTruthy();
    expect(button()?.hasAttribute('disabled')).toBe(true);
  });

  it('offers only the video where comparing is off', () => {
    phone.on = false;
    // What is on the phone from before is not offered either.
    phone.saved = [{ comparison: tries(), playable: true }];
    show();
    expect(screen.getByText('offer.filmedIt')).toBeTruthy();
    expect(buttons()).toEqual([['offer.addVideo', 'tonal']]);
  });

  it('has only the comparison long after the last log', () => {
    phone.logbook = [logged('2026-12-01 18:00:00', { isSend: true })];
    phone.saved = [{ comparison: tries(), playable: true }];
    show();
    expect(buttons()).toEqual([['offer.compare', 'tonal']]);
    cleanup();
    phone.on = false;
    show();
    expect(buttons()).toEqual([]);
  });
});
