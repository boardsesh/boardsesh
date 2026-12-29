// @vitest-environment jsdom
// What is in place of the videos while one is made of them: today's page with the `long-tasks` flag off, and the page
// of a long-running task with it on.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { native, resetNative } from '../../video-post/__tests__/fake-native';

const { app } = vi.hoisted(() => ({
  app: { isOn: true, awake: [] as string[], said: [] as string[], images: [] as object[], stood: 0 },
}));
vi.mock('../../task-progress/TellMeRow', () => ({ TellMeRow: () => null }));
vi.mock('../../../lib/long-tasks/long-tasks-flag', () => ({ isLongTasksOn: () => app.isOn }));
vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('react-native-reanimated', async () => ({
  ...(await import('./fake-reanimated')).reanimated,
  default: { View: (await import('../../video-post/__tests__/fake-native')).Box },
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34 }) }));
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('posthog-react-native', () => ({
  PostHogMaskView: ({ children }: { children?: ReactNode }) => <div data-testid="masked">{children}</div>,
}));
vi.mock('expo-image', () => ({
  Image: (props: object) => {
    app.images.push(props);
    return <i data-testid="still" />;
  },
}));
vi.mock('../../../hooks/use-keep-awake-while', () => ({
  useKeepAwakeWhile: (_on: boolean, tag: string) => void app.awake.push(tag),
}));
vi.mock('../../../hooks/use-reduce-motion', () => ({ useReduceMotion: () => false }));
vi.mock('../../../lib/announce-queued', () => ({ announceQueued: (words: string) => void app.said.push(words) }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
vi.mock('../../Icon', () => ({ Icon: ({ name }: { name: string }) => <i data-testid={`icon-${name}`} /> }));
vi.mock('../../AppMenu', () => ({ AppMenu: () => null }));
vi.mock('../../Text', () => ({ Text: ({ children }: { children?: ReactNode }) => <span>{children}</span> }));
vi.mock('../CompareText', () => ({ CompareText: ({ children }: { children?: ReactNode }) => <span>{children}</span> }));
vi.mock('../../SheetTopBar', () => ({
  SheetTopBar: ({ leading, trailing }: { leading: { kind: string; onPress: () => void }; trailing?: object }) => (
    <header data-trailing={trailing ? 'yes' : 'no'}>
      <button onClick={leading.onPress}>{leading.kind}</button>
    </header>
  ),
}));
vi.mock('../ShareArt', async () => {
  const { useEffect } = await import('react');
  return {
    ShareArt: () => {
      useEffect(() => void (app.stood += 1), []);
      return null;
    },
  };
});

import { comparison } from '../../../lib/video-compare/__tests__/comparison-fixture';
import { longTasks } from '../../../lib/long-tasks/registry';
import { SharingPage, type SharingPageProps } from '../SharingPage';

const PAIR = comparison({ owner: 'alex', other: { kind: 'try' } });
const ID = `compare-export:${PAIR.id}:1`;
const cancel = vi.fn();
const making = {
  go: 1,
  destination: 'photos',
  look: '',
  words: { mode: 'split' },
  plan: { seconds: 24 },
  stills: { a: { uri: 'a.jpg' }, b: { uri: 'b.jpg' } },
} as unknown as SharingPageProps['making'];
const page = (changes: Partial<SharingPageProps> = {}) => (
  <SharingPage
    title="Proud Mary"
    subtitle="V5 · 40°"
    comparison={PAIR}
    making={making}
    percent={42}
    onStanding={() => {}}
    onCancel={cancel}
    onClose={() => {}}
    {...changes}
  />
);
const numbers = (container: HTMLElement) => container.textContent?.match(/\d+ ?%/g) ?? [];

beforeEach(() => {
  resetNative();
  Object.assign(app, { isOn: true, awake: [], said: [], images: [], stood: 0 });
  cancel.mockClear();
  longTasks.setOwner('alex');
});
afterEach(cleanup);

it('is the page from before with the flag off, and no row', () => {
  app.isOn = false;
  const { container } = render(page());
  expect(container.textContent).toContain('Split · 0:24 · keep Boardsesh open');
  expect(screen.queryByTestId('tries-hero')).toBeNull();
  expect([app.stood, app.awake[0], longTasks.ids()]).toEqual([1, 'compare-share', []]);
});

describe('as a long-running task', () => {
  it('has one number, the sentence, and Cancel in the bar as the only button', () => {
    const { container } = render(page());
    expect(numbers(container)).toEqual(['42%']);
    expect(container.textContent).toContain('Making your video');
    expect(container.textContent).toContain('Keep Boardsesh open until this finishes.');
    const buttons = screen.getAllByRole('button');
    expect(buttons.map((button) => button.textContent)).toEqual(['cancel']);
    fireEvent.click(buttons[0]);
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('shows both tries, masked, cropped as they are watched', () => {
    const videos = {
      a: { ...PAIR.videos.a, crop: { x: 0.25, y: 0.5, zoom: 1 }, flipped: false },
      b: { ...PAIR.videos.b, crop: { x: 0.25, y: 0.5, zoom: 1 }, flipped: true },
    };
    render(page({ comparison: { ...PAIR, videos } }));
    expect(screen.getByTestId('masked').querySelectorAll('[data-testid="still"]')).toHaveLength(2);
    expect(app.images).toMatchObject([
      { source: { uri: 'a.jpg' }, cachePolicy: 'none', contentPosition: { left: '25%' } },
      { source: { uri: 'b.jpg' }, contentPosition: { left: '75%' } },
    ]);
  });

  it('goes on without a picture that could not be taken', () => {
    render(page({ making: { ...making, stills: undefined } }));
    expect(screen.getAllByTestId('icon-video')).toHaveLength(2);
  });

  it('keeps the drawn words, the phone awake and the first sentence', () => {
    const view = render(page());
    view.rerender(page({ percent: 43 }));
    expect([app.stood, app.awake[0], app.said]).toEqual([1, 'compare-share', ['Making your video']]);
  });

  it('has a row that stops it, is full once it is made, and goes with the page', () => {
    const { container, rerender, unmount } = render(page());
    expect(longTasks.get(ID)).toMatchObject({ owner: 'alex', state: { is: 'running' } });
    longTasks.actions(ID).stop?.();
    expect(cancel).toHaveBeenCalledOnce();
    act(() => rerender(page({ percent: 100, making: { ...making, isMade: true } })));
    expect(longTasks.get(ID)?.state.is).toBe('done');
    expect(native.said).toEqual(['Making your video. Done']);
    expect(container.textContent).not.toContain('42%');
    unmount();
    expect(longTasks.ids()).toEqual([]);
  });

  it('is there before the registry knows who is signed in', () => {
    longTasks.setOwner(null);
    expect(numbers(render(page()).container)).toEqual(['42%']);
  });
});
