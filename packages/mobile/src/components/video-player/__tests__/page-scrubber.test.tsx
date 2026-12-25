// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { finger } from './fake-gestures';

vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('react-native-reanimated', async () => ({
  ...(await import('../../video-compare/__tests__/fake-reanimated')).reanimated,
  default: { View: (await import('../../video-post/__tests__/fake-native')).Box },
}));
vi.mock('react-native-gesture-handler', async () => (await import('./fake-gestures')).gestureHandler);
vi.mock('../../../lib/haptics', () => ({ hapticSelection: () => {} }));

import { PageScrubber } from '../PageScrubber';

afterEach(cleanup);

const noop = () => {};
const show = (disabled: boolean) =>
  render(
    <PageScrubber
      playhead={{ value: 0, get: () => 0 } as never}
      total={20}
      elapsed={0}
      loop={null}
      isBig={false}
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
});
