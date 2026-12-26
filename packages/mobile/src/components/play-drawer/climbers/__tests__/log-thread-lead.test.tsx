// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('react-native', async () => (await import('../../../video-post/__tests__/fake-native')).reactNative);
vi.mock('react-i18next', () => import('./helpers/english'));
vi.mock('../../../Text', async () => (await import('./helpers/native-stubs')).text);
vi.mock('../../../Avatar', async () => (await import('./helpers/native-stubs')).avatar);
vi.mock('../../../PressableSurface', async () => (await import('./helpers/native-stubs')).pressable);
vi.mock('../../../../providers/theme-provider', async () => (await import('./helpers/native-stubs')).theme);
vi.mock('../../../../lib/format-relative-time', () => ({ formatRelativeTime: () => '1 day ago' }));

import type { ReactNode } from 'react';
import { LogThreadLead } from '../LogThreadLead';
import type { LogWords } from '../use-log-words';
import { serverLog } from './helpers/climb-logs-server';

const words = { result: () => 'Sent in 2', graded: () => null } as unknown as LogWords;
const NoVideo = () => null;
const show = (videos: ReactNode) =>
  render(
    <LogThreadLead
      log={serverLog('Mika')}
      words={words}
      videos={videos}
      social={<button type="button">Like</button>}
    />,
  ).container.innerHTML;

afterEach(cleanup);

it('is the same to the last point for a log without a video', () => {
  const before = show(undefined);
  cleanup();
  // What the sheet hands over: it only turns out to be nothing once it is drawn.
  expect(show(<NoVideo />)).toBe(before);
});

it('has the picture and the like on one line', () => {
  show(<i data-testid="picture" />);
  expect(screen.getByTestId('picture').parentElement).toBe(screen.getByText('Like').parentElement);
});
