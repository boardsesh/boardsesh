// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));
vi.mock('../../Button', async () => (await import('./fake-app')).controls.Button);
vi.mock('../../EmptyState', async () => (await import('./fake-app')).controls.EmptyState);
vi.mock('../../Icon', async () => (await import('../../video-post/__tests__/fake-native')).controls.Icon);
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);

import {
  allSharedVideos,
  changeSharedVideo,
  forgetSharedVideo,
  putSharedVideo,
} from '../../../lib/share-video/shared-video-store';
import { WaitingVideoLine } from '../WaitingVideoLine';

const said = () => document.body.textContent;

afterEach(() => {
  cleanup();
  allSharedVideos().forEach(({ id }) => forgetSharedVideo(id));
});

describe('the line on the sign-in screen', () => {
  it('is only there for somebody who shared a video', () => {
    render(<WaitingVideoLine />);
    expect(said()).toBe('');
    act(() =>
      putSharedVideo({ id: 'one', arrivedMs: 1, stage: { kind: 'copying' }, isUnclaimed: true, isOpened: false }),
    );
    expect(said()).toBe('Your video is waiting. Sign in, then pick its climb.');
    act(() => changeSharedVideo('one', { isOpened: true }));
    expect(said()).toBe('');
  });

  it('does not promise a video that did not make it', () => {
    putSharedVideo({
      id: 'one',
      arrivedMs: 1,
      stage: { kind: 'failed', problem: 'too-large' },
      isUnclaimed: true,
      isOpened: false,
    });
    render(<WaitingVideoLine />);
    expect(said()).toContain('Trim it in your photos first, then share it again.');
    expect(said()).not.toContain('waiting');
  });
});
