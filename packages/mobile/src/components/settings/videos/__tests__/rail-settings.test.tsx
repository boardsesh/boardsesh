// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MoreFormModel } from '../../../MoreForm.types';

const { phone } = vi.hoisted(() => ({
  phone: {
    commentsOpen: true,
    compares: true as boolean | undefined,
    climbLater: 'ready',
    tracked: [] as unknown[],
    said: [] as string[],
  },
}));
vi.mock('react-native', async () => (await import('../../../video-post/__tests__/fake-native')).reactNative);
vi.mock('react-native-paper', () => ({ Surface: ({ children }: { children: ReactNode }) => children }));
vi.mock('react-i18next', async () => (await import('../../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../../lib/announce-queued', () => ({ announceQueued: (words: string) => void phone.said.push(words) }));
vi.mock('../../../../lib/haptics', () => ({ hapticSelection: () => {} }));
vi.mock('../../../../lib/settings-analytics', () => ({
  trackSettingChanged: (...changed: unknown[]) => void phone.tracked.push(changed),
}));
vi.mock('../../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));
vi.mock('../../../Icon', () => ({ Icon: () => null }));
vi.mock(
  '../../../PressableSurface',
  async () => (await import('../../../video-post/__tests__/fake-native')).controls.PressableSurface,
);
vi.mock('../../../SwitchRow', () => ({
  SwitchRow: ({
    label,
    value,
    onValueChange,
  }: {
    label: string;
    value: boolean;
    onValueChange: (on: boolean) => void;
  }) => (
    <button role="switch" aria-checked={value} onClick={() => onValueChange(!value)}>
      {label}
    </button>
  ),
}));
vi.mock('../../../MoreForm', () => ({
  MoreForm: ({ model }: { model: MoreFormModel }) =>
    model.sections
      .flatMap(({ rows }) => rows)
      .map((row) => (row.kind === 'custom' ? <div key={row.key}>{row.content}</div> : null)),
}));
vi.mock('../../../video-compare/use-compare-tries-on', () => ({ useCompareTriesOn: () => phone.compares }));
vi.mock('../../../../hooks/use-climb-later-saves', () => ({ useClimbLaterStatus: () => phone.climbLater }));
vi.mock('../../../video-post/use-climb-video-access', () => ({
  useClimbVideoAccess: () => ({ commentsOpen: phone.commentsOpen }),
}));

import { buildStoryRegistry } from '../../../../dev/stories/registry-core';
import { videoRailStore } from '../../../../lib/video-rail';
import { native, resetNative } from '../../../video-post/__tests__/fake-native';
import railStories from '../RailSettings.stories';
import { getSetting, setSetting } from '../../../../settings';
import { useRailSettings } from '../use-rail-settings';
import { useSpeedSettings } from '../use-speed-settings';

const ALL = ['Like', 'Comments', 'Compare', 'Climb later', 'Picture of the climb'];
/** Android's native rows, which can be read without drawing them. */
const open = () => {
  native.os = 'android';
  const { result } = renderHook(useRailSettings);
  const row = (label: string) => {
    const found = result.current.rows.find((each) => 'label' in each && each.label === label);
    if (found?.kind !== 'toggle') {
      throw new Error(`no switch for ${label}`);
    }
    return found;
  };
  const restore = () => {
    const last = result.current.rows.at(-1);
    if (last?.kind !== 'button') {
      throw new Error('no way back');
    }
    return last;
  };
  const list = () => result.current.rows.flatMap((each) => (each.kind === 'toggle' ? [each.label] : []));
  const move = (label: string, words: string) =>
    act(() =>
      row(label)
        .actions?.find(({ accessibilityLabel }) => accessibilityLabel === words)
        ?.onPress(),
    );
  return { section: () => result.current, row, restore, list, move };
};

beforeEach(() => {
  resetNative();
  Object.assign(phone, { commentsOpen: true, compares: true, climbLater: 'ready', tracked: [], said: [] });
  videoRailStore.restoreDefaults();
});
afterEach(cleanup);

describe('the buttons beside a video, in Settings › Videos', () => {
  it('can be hidden and moved, and put back in one tap', () => {
    const { row, list, move, restore } = open();
    expect([list(), restore().disabled]).toEqual([[...ALL], true]);
    act(() => row('Like').onValueChange(false));
    move('Compare', 'Move Compare up');
    expect([row('Like').value, list(), restore().disabled]).toEqual([
      false,
      ['Like', 'Compare', 'Comments', 'Climb later', 'Picture of the climb'],
      false,
    ]);
    expect(videoRailStore.getLayout()).toMatchObject({
      order: ['like', 'compare', 'comments', 'climbLater', 'climb'],
      visible: { like: false },
    });
    act(() => restore().onPress());
    expect([row('Like').value, list()]).toEqual([true, ALL]);
    expect(phone.tracked).toEqual([
      ['videos', 'railButton.like', false],
      ['videos', 'railButton.moveUp', 'compare'],
      ['videos', 'railButton.preset', 'default'],
    ]);
  });

  it('tells a screen reader where a button went, and moves nothing past the ends', () => {
    const { list, move } = open();
    move('Comments', 'Move Comments down');
    expect(phone.said).toEqual(['Comments, 3 of 5']);
    move('Like', 'Move Like up');
    expect([phone.said.length, list()[0]]).toEqual([1, 'Like']);
  });

  it('has a named button each way on an iPhone too', () => {
    const [untouched] = buildStoryRegistry([
      { path: 'settings/videos/RailSettings.stories.tsx', module: railStories },
    ]).filter(({ id }) => id === 'rail-settings--untouched');
    render(<>{untouched.story.render({ onReady: () => {}, onError: () => {} })}</>);
    fireEvent.click(screen.getByRole('button', { name: 'Move Picture of the climb up' }));
    expect(phone.said).toEqual(['Picture of the climb, 4 of 5']);
    expect(screen.getAllByRole('switch').map(({ textContent }) => textContent)).toEqual([
      'Like',
      'Comments',
      'Compare',
      'Picture of the climb',
      'Climb later',
    ]);
    // What a story changes is not this phone's.
    expect(videoRailStore.getLayout().order).toEqual(['like', 'comments', 'compare', 'climbLater', 'climb']);
  });

  it('has no switch for a button that no video of theirs can have, and steps over it', () => {
    Object.assign(phone, { commentsOpen: false, compares: undefined, climbLater: 'loading' });
    const { list, move } = open();
    expect(list()).toEqual(['Like', 'Picture of the climb']);
    move('Picture of the climb', 'Move Picture of the climb up');
    expect([list(), phone.said]).toEqual([['Picture of the climb', 'Like'], ['Picture of the climb, 1 of 2']]);
    // The ones they can't see keep their switches.
    expect(videoRailStore.getLayout().visible).toMatchObject({ comments: true, compare: true, climbLater: true });
  });
});

describe('the speeds on a video, in Settings › Videos', () => {
  it('are behind one button until they ask for all of them', () => {
    setSetting('videoAllSpeeds', false);
    const { result } = renderHook(useSpeedSettings);
    const toggle = () => {
      const [only] = result.current.rows;
      if (only.kind !== 'toggle') {
        throw new Error('no switch');
      }
      return only;
    };
    expect([toggle().label, toggle().value]).toEqual(['Always show every speed', false]);
    act(() => toggle().onValueChange(true));
    expect([toggle().value, getSetting('videoAllSpeeds')]).toEqual([true, true]);
    expect(phone.tracked).toEqual([['videos', 'videoAllSpeeds', true]]);
    setSetting('videoAllSpeeds', false);
  });
});
