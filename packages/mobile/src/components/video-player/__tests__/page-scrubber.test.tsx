// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { finger } from './fake-gestures';

vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('react-native-reanimated', async () => ({
  ...(await import('../../video-compare/__tests__/fake-reanimated')).reanimated,
  default: { View: (await import('../../video-post/__tests__/fake-native')).Box },
}));
vi.mock('react-native-gesture-handler', async () => (await import('./fake-gestures')).gestureHandler);
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);
vi.mock('../../../lib/haptics', () => ({ hapticSelection: () => {} }));

import { styleOf } from '../../video-post/__tests__/fake-native';
import { PageScrubber, type LineLook } from '../PageScrubber';

afterEach(cleanup);

const noop = () => {};
const show = (disabled: boolean, look: LineLook = 'thin', at = 0, hasTimes = false) =>
  render(
    <PageScrubber
      playhead={{ value: at, get: () => at } as never}
      total={20}
      elapsed={0}
      loop={null}
      look={look}
      hasTimes={hasTimes}
      lineAt={40}
      disabled={disabled}
      onGrab={noop}
      onSeek={noop}
      onRelease={noop}
      onCutOff={noop}
      accessibilityLabel="Position"
    />,
  );

describe('the line on a page', () => {
  it('leaves a finger that goes up or down first to the pages', () => {
    show(false);
    const drag = finger.settings('pan');
    expect([drag.get('activeOffsetX'), drag.get('failOffsetY')]).toEqual([
      [-10, 10],
      [-10, 10],
    ]);
  });

  it('listens only on the page in front', () => {
    const listening = () => [finger.listening('pan'), finger.listening('tap')];
    show(false);
    expect(listening()).toEqual([1, 1]);
    cleanup();
    show(true);
    expect(listening()).toEqual([0, 0]);
  });

  it('gets thicker for a pause and for a finger, and stays where it is', () => {
    const drawn = (['thin', 'big', 'held'] as const).map((look) => {
      show(false, look);
      const { top, height } = styleOf(screen.getByTestId('scrub-line'));
      cleanup();
      return { middle: Number(top) + Number(height) / 2, height };
    });
    expect(drawn).toEqual([
      { middle: 40, height: 2 },
      { middle: 40, height: 4 },
      { middle: 40, height: 8 },
    ]);
  });

  it('says the time over the thumb of a finger that drags, and never past the edges', () => {
    // The line is 300 wide here, and the time has 160 of it.
    const over = (at: number) => {
      show(false, 'held', at);
      const pill = screen.getByTestId('drag-time');
      const [{ translateX }] = styleOf(pill.parentElement).transform as { translateX: number }[];
      const said = [pill.textContent, translateX];
      cleanup();
      return said;
    };
    expect([0, 9.44, 20].map(over)).toEqual([
      ['0:00.0 / 0:20', 0],
      ['0:09.4 / 0:20', expect.closeTo(61.6)],
      ['0:20.0 / 0:20', 140],
    ]);
  });

  it('has where they are and how long it is under its ends, once the video rests', () => {
    show(false, 'big', 7.4, true);
    expect(screen.getByTestId('rest-times').textContent).toBe('0:07.40:20');
    cleanup();
    show(false, 'big', 7.4);
    expect(screen.queryByTestId('rest-times')).toBeNull();
  });
});
