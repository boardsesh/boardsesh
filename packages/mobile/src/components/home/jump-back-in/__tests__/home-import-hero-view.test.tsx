// @vitest-environment jsdom
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HomeImportState } from '../home-import-state';

const phone = vi.hoisted(() => ({ fontScale: 1, haptic: vi.fn() }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, args?: object) => [key, ...Object.values(args ?? {})].join(' '),
  }),
}));
vi.mock('react-native', async () => (await import('./home-import-parts')).native(() => phone.fontScale));
vi.mock('../../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: {} }),
}));
vi.mock('../../../../lib/haptics', () => ({ hapticLight: phone.haptic }));
vi.mock('../../../Card', async () => ({ Card: (await import('./home-import-parts')).Card }));
vi.mock('../../../Text', async () => ({ Text: (await import('./home-import-parts')).Text }));
vi.mock('../../../Icon', () => ({ Icon: () => null }));
vi.mock('../../../NavigationChevron', () => ({ NavigationChevron: () => null }));
vi.mock('../../../PressableSurface', async () => ({
  PressableSurface: (await import('./home-import-parts')).PressableSurface,
}));
vi.mock('../../../CardActionRow', async () => ({
  CardActionRow: (await import('./home-import-parts')).CardActionRow,
}));
vi.mock('../../../task-progress/ProgressTrack', async () => ({
  ProgressTrack: (await import('./home-import-parts')).ProgressTrack,
}));

import { HomeBoardCardView } from '../HomeBoardCardView';
import { HomeImportHeroView, type HomeImportHeroViewProps } from '../HomeImportHeroView';

const taps = { onOpen: vi.fn(), onRetry: vi.fn(), onPost: vi.fn(), onHide: vi.fn() };
const progress = { fraction: 0.5, tone: 'active' } as const;
const STATES = {
  importing: { kind: 'importing', title: 'Importing 12 videos', status: 'Bringing in 6 of 12', progress },
  look: { kind: 'look', count: 4, filed: 17, status: null, progress },
  awaiting: {
    kind: 'importing',
    title: 'Importing 12 videos',
    status: 'Waiting for a signal',
    progress,
    canCheck: true,
  },
  question: { kind: 'question', title: 'One question for you' },
  done: { kind: 'done', title: '12 videos saved', toPost: 6, places: 12 },
  nothingToPost: { kind: 'done', title: '12 videos saved', toPost: 0, places: 12 },
  failed: { kind: 'ended', title: 'No videos came in', status: 'Phone is full', canRetry: true },
  stopped: { kind: 'ended', title: 'Importing 12 videos', status: 'Stopped', canRetry: false },
} as const satisfies Record<string, HomeImportState>;

const show = (state: HomeImportState, props: Partial<HomeImportHeroViewProps> = {}) =>
  render(createElement(HomeImportHeroView, { state, stills: ['still'], ...taps, ...props }));
const buttons = () => screen.getAllByRole('button').map((button) => button.getAttribute('data-testid'));
const tap = (testId: string) => fireEvent.click(screen.getByTestId(testId));

beforeEach(() => {
  phone.fontScale = 1;
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('while it waits', () => {
  it('says how far it is, and the card opens the import', () => {
    show(STATES.importing);
    expect(buttons()).toEqual(['home-import-open']);
    expect(screen.getByTestId('home-import-open').getAttribute('aria-label')).toBe(
      'wizard.home.title, Importing 12 videos, Bringing in 6 of 12',
    );
    expect(document.querySelector('progress')?.dataset).toMatchObject({ fraction: '0.5', tone: 'active' });
    tap('home-import-open');
    expect(taps.onOpen).toHaveBeenCalledOnce();
    expect(phone.haptic).toHaveBeenCalledOnce();
  });

  it('counts what needs a look, and Carry on opens it', () => {
    show(STATES.look);
    expect(screen.getByLabelText('wizard.home.title, check.needLook 4, check.filed 17')).toBeTruthy();
    expect(buttons()).toEqual(['home-import-hide', 'home-import-carry-on']);
    tap('home-import-carry-on');
    expect(taps.onOpen).toHaveBeenCalledOnce();
    tap('home-import-hide');
    expect(taps.onHide).toHaveBeenCalledOnce();
  });

  it('offers its questions while it waits for a signal', () => {
    show(STATES.awaiting, { onHide: undefined });
    expect(screen.getByLabelText('wizard.home.title, Importing 12 videos, Waiting for a signal')).toBeTruthy();
    expect(buttons()).toEqual(['home-import-carry-on']);
  });

  it('says what it still does beside the look, and nothing of a count of none', () => {
    show({ ...STATES.look, filed: 0, status: 'Checking for sends', progress: null });
    expect(screen.getByLabelText('wizard.home.title, check.needLook 4, Checking for sends')).toBeTruthy();
    expect(document.querySelector('progress')).toBeNull();
  });

  it('has a question in the words of the import', () => {
    show(STATES.question, { onHide: undefined });
    expect(screen.getByLabelText('wizard.home.title, One question for you')).toBeTruthy();
    expect(buttons()).toEqual(['home-import-carry-on']);
  });

  it('keeps its words at a large text size', () => {
    phone.fontScale = 2;
    show(STATES.look, { stills: [], onHide: undefined });
    expect(screen.getByText('check.needLook 4')).toBeTruthy();
    expect(buttons()).toEqual(['home-import-carry-on']);
  });
});

describe('once it is over', () => {
  it('offers the sends, and the words open the import', () => {
    show(STATES.done);
    expect(buttons()).toEqual(['home-import-open', 'home-import-hide', 'home-import-post']);
    expect(screen.getByTestId('home-import-open').getAttribute('aria-label')).toBe(
      '12 videos saved, wizard.home.ready 6',
    );
    expect(screen.getByTestId('home-import-post').textContent).toBe('wizard.done.post 6');
    tap('home-import-post');
    expect(taps.onPost).toHaveBeenCalledOnce();
    expect(taps.onOpen).not.toHaveBeenCalled();
    tap('home-import-hide');
    expect(taps.onHide).toHaveBeenCalledOnce();
  });

  it('has one way in when there is nothing to post or to try again', () => {
    show(STATES.nothingToPost);
    expect(buttons()).toEqual(['home-import-hide', 'home-import-see']);
    cleanup();
    show(STATES.stopped, { onRetry: undefined, onHide: undefined });
    expect(buttons()).toEqual(['home-import-see']);
    tap('home-import-see');
    expect(taps.onOpen).toHaveBeenCalledOnce();
  });

  it('has the room for its sends before they are counted', () => {
    show({ ...STATES.done, toPost: null }, { stills: [] });
    const places = () => screen.getByTestId('home-import-strip').children.length;
    const lines = () => [...document.querySelectorAll('p')].length;
    expect([places(), lines()]).toEqual([3, 2]);
    expect(buttons()).toEqual(['home-import-hide', 'home-import-see']);
    expect(screen.getByLabelText('12 videos saved')).toBeTruthy();
    cleanup();
    show(STATES.done, { stills: ['one', 'two', 'three'] });
    expect([places(), lines()]).toEqual([3, 2]);
    cleanup();
    show(STATES.nothingToPost, { stills: ['one', 'two', 'three'] });
    expect([places(), lines()]).toEqual([3, 2]);
  });

  it('says why nothing came in, with Try again', () => {
    show(STATES.failed);
    expect(screen.getByTestId('home-import-open').getAttribute('aria-label')).toBe('No videos came in, Phone is full');
    tap('home-import-retry');
    expect(taps.onRetry).toHaveBeenCalledOnce();
  });
});

const noop = () => {};
it.each(Object.entries(STATES))('leaves Climb the only filled button: %s', (_, state) => {
  render(
    createElement(HomeBoardCardView, {
      state: { kind: 'board', summary: { name: 'Kilter', detail: '40°' }, session: null, climbingHere: 0 },
      onClimb: noop,
      onSwitchBoard: noop,
      onFindBoard: noop,
      onStartSession: noop,
      onOpenSession: noop,
      onJoinHere: noop,
      onRetry: noop,
    }),
  );
  show(state);
  const filled = [...document.querySelectorAll('[data-variant="filled"]')];
  expect(filled.map((button) => button.getAttribute('data-testid'))).toEqual(['home-board-climb']);
});
