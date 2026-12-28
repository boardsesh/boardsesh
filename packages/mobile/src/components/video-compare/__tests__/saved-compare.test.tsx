// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Comparison, ComparisonChange } from '../../../lib/video-compare/comparison';
import type { CompareMenuAction } from '../CompareTopBar';

const { phone } = vi.hoisted(() => ({
  phone: {
    sure: true,
    asked: [] as string[],
    /** How many times deleting still fails. */
    failures: 0,
    picking: false,
    picks: 0,
    deleted: [] as string[],
    writes: [] as Comparison[],
    ready: (_id: string, _lineUp: boolean) => {},
    /** The sheet for a reel, and what it was opened with. */
    reelOpen: false,
    reels: [] as unknown[],
    /** A video that was posted here: on its way down, and what was asked for. */
    downloading: false,
    hosted: [] as unknown[],
    cancelled: 0,
    /** Of a pair with a picked video: whose file is still here, and what goes beside their own next. */
    kept: [] as string[],
    beside: [] as unknown[],
    unsaved: 0,
  },
}));
vi.mock('react-native', () => ({
  ActivityIndicator: ({ accessibilityLabel }: { accessibilityLabel: string }) => <i aria-label={accessibilityLabel} />,
}));
vi.mock('../../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => 1,
  isAuthCredentialGenerationCurrent: () => true,
}));
vi.mock('../use-pick-try', () => ({ usePickTry: () => async () => null }));
vi.mock('../pick-beside', () => ({
  pickBeside: async ({ climb, mine }: { climb: unknown; mine: unknown }) => {
    phone.beside.push({ climb, mine });
    if (phone.unsaved > 0) {
      phone.unsaved -= 1;
      throw new Error('disk full');
    }
    return { comparison: { id: 'five', moves: [] }, restored: false };
  },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ formatGrade: () => 'V5' }) }));
vi.mock('../../../lib/error-reporting', () => ({ reportError: () => {} }));
vi.mock('../../../lib/video-compare/comparison-store', () => ({
  deleteComparison: async ({ id }: Comparison) => {
    if (phone.failures > 0) {
      phone.failures -= 1;
      throw new Error('locked');
    }
    phone.deleted.push(id);
  },
  videoUri: ({ file }: { file: string }) => (phone.kept.includes(file) ? file : null),
  updateComparison: async (comparison: Comparison) => void phone.writes.push(comparison),
}));
vi.mock('../../../providers/dialog-provider', () => ({
  useConfirm:
    () =>
    async ({ title }: { title: string }) => {
      phone.asked.push(title);
      return phone.sure;
    },
}));
vi.mock('../../Button', () => ({
  Button: ({ title, onPress }: { title: string; onPress: () => void }) => <button onClick={onPress}>{title}</button>,
}));
vi.mock('../../story-player/story-palette', () => ({ storyColors: {} }));
type BarProps = { title: string; children?: ReactNode; menu?: readonly CompareMenuAction[] };
const Menu = ({ actions }: { actions: readonly CompareMenuAction[] }) =>
  actions.map(({ label, onSelect }) => (
    <button key={label} onClick={onSelect}>
      {label}
    </button>
  ));
vi.mock('../ComparePage', () => ({
  ComparePage: ({ title, menu = [], children }: BarProps) => (
    <div data-testid="page">
      <h1>{title}</h1>
      <Menu actions={menu} />
      {children}
    </div>
  ),
  ComparePageText: ({ children }: { children: string }) => <p>{children}</p>,
  CompareGetting: ({ words, onCancel }: { words: string; onCancel?: () => void }) => (
    <div>
      <p>{words}</p>
      {onCancel ? <button onClick={onCancel}>cancel</button> : null}
    </div>
  ),
}));
vi.mock('../CompareView', () => ({
  CompareView: ({
    actions,
    startLiningUp,
    inPlaceOfVideos,
    onChange,
  }: {
    actions: readonly CompareMenuAction[];
    startLiningUp: boolean;
    inPlaceOfVideos: ReactNode;
    onChange: (change: ComparisonChange) => void;
  }) =>
    inPlaceOfVideos ?? (
      <div data-testid="videos" data-lining-up={String(startLiningUp)}>
        <button onClick={() => onChange({ mode: 'ghost' })}>ghost</button>
        <Menu actions={actions} />
      </div>
    ),
}));
vi.mock('../use-compare-tries', () => ({
  useCompareTries: ({ onReady }: { onReady: typeof phone.ready }) => {
    phone.ready = onReady;
    return {
      picking: phone.picking,
      pick: async () => {
        phone.picks += 1;
      },
    };
  },
}));

vi.mock('../use-compare-hosted', () => ({
  useCompareHosted: (_owner: string, _generation: number, _surface: string, onReady: typeof phone.ready) => ({
    isGetting: phone.downloading,
    cancel: () => {
      phone.cancelled += 1;
    },
    start: (hosted: unknown) => {
      phone.hosted.push(hosted);
      phone.ready = onReady;
    },
  }),
}));
vi.mock('../use-compare-reel-sheet', () => ({
  useCompareReelSheet: (_owner: string, _surface: string, onReady: typeof phone.ready) => ({
    open: (reel: unknown) => phone.reels.push(reel),
    sheet: phone.reelOpen ? <button onClick={() => onReady('three', true)}>reel sheet</button> : null,
    isOpen: phone.reelOpen,
  }),
}));

import { comparison } from '../../../lib/video-compare/__tests__/comparison-fixture';
import { SavedCompare } from '../SavedCompare';

const SOURCES = { a: 'file:///mine.mov', b: 'file:///theirs.mp4' };
function show(saved = comparison(), sources: typeof SOURCES | null = SOURCES, startLiningUp = false) {
  const onClose = vi.fn();
  const onPicked = vi.fn();
  const page = () => (
    <SavedCompare
      comparison={saved}
      sources={sources}
      startLiningUp={startLiningUp}
      onClose={onClose}
      onPicked={onPicked}
    />
  );
  const { rerender } = render(page());
  return { onClose, onPicked, again: () => rerender(page()) };
}
const press = (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });

beforeEach(() => {
  Object.assign(phone, {
    sure: true,
    asked: [],
    failures: 0,
    picking: false,
    picks: 0,
    deleted: [],
    writes: [],
    reelOpen: false,
    reels: [],
    downloading: false,
    hosted: [],
    cancelled: 0,
    kept: [],
    beside: [],
    unsaved: 0,
  });
});
afterEach(cleanup);

describe('SavedCompare', () => {
  it('keeps what the climber changes, and writes nothing before that', async () => {
    show();
    expect(phone.writes).toEqual([]);
    await press('ghost');
    expect(phone.writes).toEqual([comparison({ mode: 'ghost' })]);
  });

  it('starts on lining up only when no move is lined up yet', () => {
    show(comparison(), SOURCES, true);
    expect(screen.getByTestId('videos').dataset.liningUp).toBe('false');
    cleanup();
    show(comparison({ moves: [] }), SOURCES, true);
    expect(screen.getByTestId('videos').dataset.liningUp).toBe('true');
  });

  it('deletes the comparison and closes, once the climber is sure', async () => {
    phone.sure = false;
    const { onClose } = show();
    await press('compare.delete');
    expect([phone.deleted, onClose.mock.calls.length]).toEqual([[], 0]);
    phone.sure = true;
    await press('compare.delete');
    expect(phone.deleted).toEqual(['one']);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('says so when it could not be deleted, and offers to try again', async () => {
    phone.failures = 1;
    const { onClose } = show();
    await press('compare.delete');
    expect(phone.asked).toEqual(['compare.deleteTitle', 'compare.deleteFailed']);
    expect(phone.deleted).toEqual(['one']);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('lets go of the videos while others are being picked, and opens those', async () => {
    const { onPicked, again } = show(comparison({ other: { kind: 'try' } }));
    await press('compare.pickOthers');
    expect(phone.picks).toBe(1);
    phone.picking = true;
    again();
    expect(screen.queryByTestId('videos')).toBeNull();
    expect(screen.getByText('offer.getting')).toBeTruthy();
    phone.ready('two', true);
    expect(onPicked).toHaveBeenCalledWith('two', true);
  });

  it('asks for the videos again when the phone has cleared them, and says the moves are safe', async () => {
    show(comparison({ other: { kind: 'try' } }), null);
    expect(screen.getByText('compare.missing')).toBeTruthy();
    expect(screen.getByText('compare.missingMoves')).toBeTruthy();
    await press('compare.pickAgain');
    expect(phone.picks).toBe(1);
    cleanup();
    show(comparison({ moves: [] }), null);
    expect(screen.queryByText('compare.missingMoves')).toBeNull();
  });

  it('asks for the reel and the try apart when it was a reel, so it knows whose is whose', async () => {
    const { climb } = comparison();
    const reel = { climb, link: 'https://www.instagram.com/reel/aaa/', name: '@samclimbs' };
    const { onPicked, again } = show();
    await press('compare.pickOthers');
    expect([phone.picks, phone.reels]).toEqual([0, [reel]]);
    phone.reelOpen = true;
    again();
    // Both players let go of their videos under the sheet.
    expect(screen.queryByTestId('videos')).toBeNull();
    await press('reel sheet');
    expect(onPicked).toHaveBeenCalledWith('three', true);
    cleanup();
    phone.reelOpen = false;
    show(comparison(), null);
    await press('compare.pickAgain');
    expect([phone.picks, phone.reels]).toEqual([0, [reel, reel]]);
  });

  it('downloads a video that was posted here again, and can be told to stop', async () => {
    const other = { kind: 'climber', name: 'Sam', reel: null, video: 'v-sam' } as const;
    const { climb, videos } = comparison();
    const { onPicked, again } = show(comparison({ other }));
    await press('compare.pickOthers');
    const { seconds, width, height } = videos.b;
    expect(phone.hosted).toEqual([{ id: 'v-sam', climb, seconds, width, height, other }]);
    expect([phone.picks, phone.reels]).toEqual([0, []]);
    phone.downloading = true;
    again();
    // The two players are gone while a third video comes in.
    expect(screen.queryByTestId('videos')).toBeNull();
    await press('cancel');
    expect(phone.cancelled).toBe(1);
    phone.ready('four', false);
    expect(onPicked).toHaveBeenCalledWith('four', false);
  });

  describe('with a video of somebody else from their photos', () => {
    const { climb, videos } = comparison();
    const attempt = { id: 'mine', startMs: 1500 };
    const picked = () =>
      comparison({
        other: { kind: 'climber', name: null, reel: null },
        videos: { a: { ...videos.a, file: '', attempt }, b: videos.b },
      });
    const { seconds, width, height, bytes } = videos.a;
    const beside = { climb, mine: { uri: '', attempt, seconds, width, height, bytes } };

    it('keeps their own side and asks for the other one again', async () => {
      const { onPicked } = show(picked());
      await press('compare.pickOthers');
      expect([phone.beside, phone.picks, phone.reels, phone.hosted]).toEqual([[beside], 0, [], []]);
      expect(onPicked).toHaveBeenCalledWith('five', true);
    });

    it('offers to try again when that could not be saved', async () => {
      phone.unsaved = 1;
      const { onPicked } = show(picked());
      await press('compare.pickOthers');
      expect(phone.asked).toEqual(['offer.failed']);
      expect(phone.beside).toEqual([beside, beside]);
      expect(onPicked).toHaveBeenCalledOnce();
    });

    it('asks for it when the phone has cleared it, and not when it is their own that is gone', async () => {
      show(picked(), null);
      expect(screen.getByText('compare.missingMoves')).toBeTruthy();
      expect(screen.queryByText('archiveCompare.missing')).toBeNull();
      await press('archiveCompare.pick');
      expect(phone.beside).toEqual([beside]);
      cleanup();
      phone.kept = ['theirs.mp4'];
      show(picked(), null);
      expect(screen.getByText('archiveCompare.missing')).toBeTruthy();
      expect(screen.queryByText('archiveCompare.pick')).toBeNull();
    });
  });

  it('says it is getting the videos there too', () => {
    phone.picking = true;
    show(comparison(), null);
    expect(screen.getByText('offer.getting')).toBeTruthy();
    expect(screen.queryByText('compare.missing')).toBeNull();
  });
});
