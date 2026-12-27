// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

type TextProps = {
  numberOfLines: number;
  onTextLayout?: (event: { nativeEvent: { lines: { text: string }[] } }) => void;
};
const { drawn } = vi.hoisted(() => ({ drawn: { text: null as TextProps | null } }));
vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('expo-image', () => ({ Image: () => null }));
vi.mock('posthog-react-native', () => ({ PostHogMaskView: ({ children }: { children?: ReactNode }) => children }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../PressableSurface', () => ({ PressableSurface: () => null }));
vi.mock('../../Text', () => ({
  Text: (props: TextProps & { children: string }) => {
    drawn.text = props;
    return <span>{props.children}</span>;
  },
}));

import { VideoCardName } from '../VideoCardFace';

const show = (name: string, size: 'default' | 'compact' = 'compact') =>
  render(<VideoCardName size={size}>{name}</VideoCardName>);
const layOut = (...lines: string[]) =>
  act(() => drawn.text?.onTextLayout?.({ nativeEvent: { lines: lines.map((text) => ({ text })) } }));

afterEach(cleanup);

describe('the name on a video card', () => {
  it('takes two lines on the half-size card when it breaks at a space', () => {
    show('Left Hand First');
    layOut('Left Hand ', 'First');
    expect(drawn.text?.numberOfLines).toBe(2);
  });

  it('keeps one word, such as a handle, on one line', () => {
    show('@samclimbs');
    expect(drawn.text?.numberOfLines).toBe(1);
  });

  it('goes back to one line when a word would be cut in two', () => {
    show('Go Supercalifragilistic');
    layOut('Go Superc', 'alifrag');
    expect(drawn.text?.numberOfLines).toBe(1);
  });

  it('stays on one line on the card of full size', () => {
    show('Left Hand First', 'default');
    expect(drawn.text?.numberOfLines).toBe(1);
  });
});
