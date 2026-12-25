// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const NOW = Date.UTC(2026, 11, 24, 17);
const MINUTE = 60_000;

vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('posthog-react-native', () => ({
  PostHogMaskView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../lib/clock', () => ({ nowMs: () => NOW }));
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);

import { SharedVideoCard } from '../SharedVideoCard';

const show = (filmedMs: number | null) => {
  render(<SharedVideoCard still={null} seconds={24} filmedMs={filmedMs} />);
  return screen.getByLabelText(/^Your video/).getAttribute('aria-label');
};

afterEach(cleanup);

describe('SharedVideoCard', () => {
  it('says when it was filmed', () => {
    expect(show(NOW - 5 * MINUTE)).toBe('Your video, Filmed 5 minutes ago, 24 seconds');
  });

  it('never says that it was filmed in the future, when the clock of the phone that filmed it is ahead', () => {
    expect(show(NOW + 4 * MINUTE)).toBe('Your video, Filmed a few seconds ago, 24 seconds');
  });

  it('says nothing about it when the file doesn’t', () => {
    expect(show(null)).toBe('Your video, 24 seconds');
  });
});
