import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const phone = vi.hoisted(() => ({ OS: 'ios', isPad: false, width: 393, height: 852 }));
vi.mock('react-native', () => ({ Platform: phone, Dimensions: { get: () => phone } }));
vi.mock('expo-router', () => ({ Stack: { Screen: () => null } }));

import { fullScreenCovers } from '../full-screen-covers';

type Options = (navigated: { route: { params?: object } }) => Record<string, unknown>;
const PHONE = { OS: 'ios', isPad: false, width: 393, height: 852 };
const IPAD = { OS: 'ios', isPad: true, width: 1366, height: 1024 };
const ANDROID = { OS: 'android', isPad: false, width: 412, height: 915 };

/** How the Post screen is presented, for the params it was pushed with. */
function presented(params?: object) {
  const covers: ReactElement<{ options?: unknown }>[] = fullScreenCovers;
  const options = covers.find(({ key }) => key === 'post-video')?.props.options as Options;
  const { presentation, animation, contentStyle } = options({ route: { params } });
  return { presentation, animation, contentStyle };
}

beforeEach(() => {
  Object.assign(phone, PHONE);
});

describe('the Post screen', () => {
  it.each([
    ['a phone', PHONE, 'transparentModal'],
    ['an iPad', IPAD, 'modal'],
    // A `modal` would take away the climb that it was opened from.
    ['Android', ANDROID, 'transparentModal'],
  ])('is there at once and see-through when it opens the picker, on %s', (_what, device, presentation) => {
    Object.assign(phone, device);
    expect(presented({ id: 'one', picks: 'yes' })).toEqual({
      presentation,
      animation: 'none',
      contentStyle: { backgroundColor: 'transparent' },
    });
  });

  it.each([
    ['a phone', PHONE, 'transparentModal', 'slide_from_bottom'],
    // The card's own animation.
    ['an iPad', IPAD, 'modal', undefined],
    ['Android', ANDROID, 'modal', 'slide_from_bottom'],
  ])('slides in like New climb with a video on it, on %s', (_what, device, presentation, animation) => {
    Object.assign(phone, device);
    expect(presented({ id: 'one' })).toEqual({ presentation, animation, contentStyle: undefined });
    expect(presented()).toEqual({ presentation, animation, contentStyle: undefined });
  });
});
