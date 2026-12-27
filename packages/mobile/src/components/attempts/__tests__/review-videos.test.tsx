// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { useEffect, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ImportJob, ImportSlot } from '../../../lib/attempts/import-job-state';
import type { Archive } from '../../../lib/attempts/use-archive';
import type { SortingHabits } from '../../your-videos/use-sorting-habits';

const state = vi.hoisted(() => ({
  screen: 'list' as string,
  linked: 0,
  splitting: false,
  job: null as Partial<ImportJob> | null,
  gate: null as { access: string } | null,
  arrival: null as { step: string } | null,
  hasClips: true,
  said: vi.fn(),
  mounted: 0,
  unmounted: 0,
}));
const pass = ({ children }: { children?: ReactNode }) => <>{children}</>;

vi.mock('react-native', () => ({
  AccessibilityInfo: { announceForAccessibility: state.said },
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  Platform: { OS: 'android', select: (options: { android?: unknown }) => options.android },
  StyleSheet: { create: (styles: unknown) => styles, absoluteFill: {} },
  View: ({
    children,
    accessibilityElementsHidden,
    importantForAccessibility,
    pointerEvents,
  }: Record<string, unknown>) => (
    <div
      data-hidden={String(!!accessibilityElementsHidden)}
      data-important={String(importantForAccessibility)}
      data-pointer={String(pointerEvents)}
    >
      {children as ReactNode}
    </div>
  ),
}));
vi.mock('react-native-reanimated', () => {
  const fade = { duration: () => undefined };
  return { default: { View: pass }, FadeIn: fade, FadeOut: fade };
});
vi.mock('posthog-react-native', () => ({
  PostHogMaskView: ({ children }: { children?: ReactNode }) => <div data-testid="masked">{children}</div>,
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../hooks/use-keep-awake-while', () => ({ useKeepAwakeWhile: vi.fn() }));
vi.mock('../../../providers/theme-provider', () => ({ AlwaysDark: pass }));
vi.mock('../../Button', () => ({ Button: ({ title }: { title: string }) => <button>{title}</button> }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../ReadableColumn', () => ({
  ReadableColumn: ({ children, accessibilityElementsHidden, importantForAccessibility }: Record<string, unknown>) => (
    <section
      data-testid="column"
      data-hidden={String(!!accessibilityElementsHidden)}
      data-important={String(importantForAccessibility)}
    >
      {children as ReactNode}
    </section>
  ),
}));
vi.mock('../../Text', () => ({ Text: pass }));
vi.mock('../ImportStatus', () => ({ ImportStatus: () => <p>import row</p> }));
vi.mock('../ImportGate', () => ({ ImportGate: () => <p>gate</p> }));
vi.mock('../ReviewArrival', () => ({
  ReviewArrival: ({ moment, hasRow }: { moment: { step: string }; hasRow: boolean }) => (
    <p>{hasRow ? 'only piles' : moment.step}</p>
  ),
}));
vi.mock('../ReviewBackdrop', () => ({ ReviewBackdrop: () => <p>wash</p> }));
vi.mock('../ClimbOfRecordings', () => ({ ClimbOfRecordings: () => <p>choice</p> }));
vi.mock('../ReviewSaved', () => ({ ReviewSaved: () => <p>saved</p> }));
vi.mock('../ReviewTopBar', () => ({ ReviewTopBar: () => <p>review bar</p> }));
vi.mock('../../your-videos/SortingPlayer', () => ({
  SortingPlayer: ({ habits: { sound, lastSlow } }: { habits: SortingHabits }) => (
    <>
      <p>player</p>
      <button
        onClick={() => {
          sound.onToggle();
          lastSlow.current = 0.25;
        }}
      >
        {`${sound.isOn ? 'sound' : 'silent'} ${lastSlow.current}`}
      </button>
    </>
  ),
}));
vi.mock('../review-text', () => ({ useReviewText: () => ({ whenOf: () => 'when' }) }));
vi.mock('../ReviewList', () => ({
  ReviewList: () => {
    useEffect(() => {
      state.mounted += 1;
      return () => {
        state.unmounted += 1;
      };
    }, []);
    return <p>list</p>;
  },
}));
vi.mock('../use-video-review', () => ({
  useVideoReview: () => {
    const reading = { clip: { id: 'one' } };
    return {
      clips: state.hasClips ? [reading.clip] : [],
      arrival: state.arrival,
      ordered: [reading],
      groups: [],
      index: 0,
      matches: new Map(),
      recent: [],
      climbBefore: () => undefined,
      place: {
        screen: state.screen,
        count: 1,
        covers: [],
        ids: ['one'],
        saved: { ids: ['one'], covers: [], linked: state.linked },
      },
      reading: state.screen === 'play' ? reading : undefined,
      splitting: state.splitting,
      chosen: state.screen === 'choose' ? [reading] : [],
      job: state.job,
      gate: { step: state.gate },
      back: vi.fn(),
    };
  },
}));

const { ReviewVideos } = await import('../ReviewVideos');
const screen = (focused = true) => (
  <ReviewVideos archive={{} as Archive} mode="resume" surface="logbook" focused={focused} onClose={vi.fn()} />
);

/** One video of an import could not be read. */
const missedOne = (): Partial<ImportJob> => ({
  phase: 'done',
  total: 3,
  repeats: 0,
  slots: [{ index: 2, state: 'failed', problem: 'unreadable', slow: false } as ImportSlot],
});
const timesSaid = (words: string) => state.said.mock.calls.filter(([said]) => said === words).length;

afterEach(() => {
  cleanup();
  state.said.mockClear();
  Object.assign(state, {
    screen: 'list',
    linked: 0,
    splitting: false,
    job: null,
    gate: null,
    arrival: null,
    hasClips: true,
    mounted: 0,
    unmounted: 0,
  });
});

describe('ReviewVideos', () => {
  it('has the player over the list, out of sight of session replay and with nothing behind it to land on', () => {
    state.screen = 'play';
    const view = render(screen());
    const column = () => {
      const { hidden, important } = view.getByTestId('column').dataset;
      return [hidden, important];
    };
    expect(view.getByText('player').closest('[data-testid="masked"]')).toBeTruthy();
    expect(view.getByText('player').closest('[data-testid="column"]')).toBeNull();
    expect(column()).toEqual(['true', 'no-hide-descendants']);
    state.splitting = true;
    view.rerender(screen());
    expect(state.said).toHaveBeenLastCalledWith('turns.find');
    state.splitting = false;
    state.screen = 'choose';
    view.rerender(screen());
    view.getByText('choice');
    expect(column()).toEqual(['false', 'auto']);
    expect(view.queryByText('player')).toBeNull();
    expect(view.queryByText('review bar')).toBeNull();
  });

  it('keeps the row of an import under the player, where only the player has one to land on', () => {
    state.job = missedOne();
    state.screen = 'play';
    const view = render(screen());
    expect(view.getByText('import row').closest('[data-testid="column"]')?.getAttribute('data-hidden')).toBe('true');
  });

  it('says what happened to an import once, wherever they go meanwhile', () => {
    state.job = missedOne();
    const view = render(screen());
    expect(timesSaid('bulk.arriving.missed')).toBe(1);
    for (const patch of [
      { screen: 'play' },
      { screen: 'play', splitting: true },
      { screen: 'play', splitting: false },
      { screen: 'choose' },
      { screen: 'list' },
    ]) {
      Object.assign(state, patch);
      view.rerender(screen());
    }
    expect(timesSaid('bulk.arriving.missed')).toBe(1);
    // They tried again, and it went wrong again.
    state.job = { ...missedOne(), phase: 'importing', slots: [] };
    view.rerender(screen());
    state.job = missedOne();
    view.rerender(screen());
    expect(timesSaid('bulk.arriving.missed')).toBe(2);
  });

  it('keeps what an import has to say until they are back from another screen', () => {
    state.job = missedOne();
    const view = render(screen(false));
    expect(timesSaid('bulk.arriving.missed')).toBe(0);
    view.rerender(screen());
    expect(timesSaid('bulk.arriving.missed')).toBe(1);
  });

  it('keeps the sound and the slow speed they picked over a climb choice', () => {
    state.screen = 'play';
    const view = render(screen());
    fireEvent.click(view.getByText('silent 0.5'));
    state.screen = 'choose';
    view.rerender(screen());
    expect(view.queryByText('player')).toBeNull();
    state.screen = 'play';
    view.rerender(screen());
    view.getByText('sound 0.25');
  });

  it('keeps the list where it was while a video or a climb choice is open, out of reach', () => {
    const view = render(screen());
    const layer = () => view.getByText('list').parentElement?.dataset;
    expect(layer()).toMatchObject({ hidden: 'false', important: 'auto', pointer: 'auto' });
    for (const [place, shown] of [
      ['play', 'player'],
      ['choose', 'choice'],
    ]) {
      state.screen = place;
      view.rerender(screen());
      view.getByText(shown);
      expect(layer()).toMatchObject({ hidden: 'true', important: 'no-hide-descendants', pointer: 'none' });
    }
    state.screen = 'list';
    view.rerender(screen());
    expect(layer()).toMatchObject({ hidden: 'false' });
    expect(state).toMatchObject({ mounted: 1, unmounted: 0 });
  });

  it('tells a screen reader where it is after the screen before the picker, and where the videos went', () => {
    state.gate = { access: 'unasked' };
    const view = render(screen());
    view.getByText('gate');
    state.gate = null;
    view.rerender(screen());
    expect(state.said).toHaveBeenLastCalledWith('bulk.title');
    Object.assign(state, { screen: 'saved', linked: 1 });
    view.rerender(screen());
    expect(state.said).toHaveBeenLastCalledWith('linking.saved');
  });

  it('drops the list once everything is saved', () => {
    state.screen = 'saved';
    const view = render(screen());
    view.getByText('saved');
    expect(view.queryByText('list')).toBeNull();
    // The bar stays where it was, whatever the page under it does.
    view.getByText('review bar');
  });

  it('holds the videos back until the list can be drawn once, under one bar', () => {
    Object.assign(state, { hasClips: false, arrival: { step: 'opening' } });
    const view = render(screen());
    view.getByText('opening');
    view.getByText('review bar');
    Object.assign(state, { hasClips: true, arrival: { step: 'matching' } });
    view.rerender(screen());
    view.getByText('matching');
    expect(view.queryByText('list')).toBeNull();
    state.arrival = null;
    view.rerender(screen());
    view.getByText('list');
    expect(view.queryByText('matching')).toBeNull();
    expect(state.mounted).toBe(1);
  });

  it('shows only its bar until Photos opens, because the intro can still come', () => {
    Object.assign(state, { hasClips: false, arrival: { step: 'starting' } });
    const view = render(screen());
    view.getByText('review bar');
    for (const words of ['starting', 'wash', 'attempts.import']) {
      expect(view.queryByText(words)).toBeNull();
    }
  });

  it('says how copies come in once, in the row that has Stop', () => {
    const job: Partial<ImportJob> = { phase: 'importing', slots: [{ state: 'waiting' } as ImportSlot] };
    Object.assign(state, { hasClips: false, arrival: { step: 'getting' }, job });
    const view = render(screen());
    view.getByText('import row');
    view.getByText('only piles');
  });

  it('offers to import again when there is nothing here and nothing on its way', () => {
    state.hasClips = false;
    const view = render(screen());
    view.getByText('attempts.import');
  });
});
