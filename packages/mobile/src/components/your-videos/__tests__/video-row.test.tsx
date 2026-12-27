// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ArtRowProps } from '../../ArtRow';
import { yourVideos } from '../../../dev/fixtures/your-videos';

vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: {}, selection: {} }),
}));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../StatusPill', () => ({ StatusPill: ({ label }: { label: string }) => <b>{label}</b> }));
vi.mock('../../Text', () => ({ Text: ({ children }: { children?: ReactNode }) => <p>{children}</p> }));
vi.mock('../../ArtRow', () => ({
  // Without a label of its own a screen reader reads the text of the row.
  ArtRow: ({ subtitle, accessibilityLabel, status, keepsStatusOnLine }: ArtRowProps) => (
    <div aria-label={accessibilityLabel}>
      {keepsStatusOnLine ? <i>{status}</i> : null}
      {subtitle}
    </div>
  ),
}));

import { VideoRow } from '../VideoRow';

const videos = yourVideos(((key: string) => key) as never, 'en-US').days.flatMap((day) => day.videos);
function line(id: string, cloud: string | null, isSelected: boolean | null = null) {
  const video = videos.find((one) => one.id === id)!;
  const nothing = () => null;
  const { container } = render(
    <VideoRow
      {...{ video, cloud, isSelected }}
      hasClimb
      stillOf={nothing}
      gradeOf={nothing}
      onOpen={vi.fn()}
      onSelect={vi.fn()}
    />,
  );
  expect(container.querySelector('[aria-label]')).toBeNull();
  return container.textContent;
}
afterEach(cleanup);

it('says on its second line how a video stands with iCloud', () => {
  expect(line('send', null)).toBe('Send · 40° · 0:20');
  expect(line('send', 'iCloud · 42%')).toBe('Send · 40° · 0:20 · iCloud · 42%');
});

it('keeps to a short word while they select', () => {
  expect(line('send', 'iCloud · 42%', false)).toBe('Send · 40° · 0:20 · In iCloud');
  expect(line('send', null, true)).toBe('Send · 40° · 0:20');
});

it('says one thing about a video that is missing', () => {
  expect(line('missing', 'In iCloud')).not.toContain('iCloud');
});

it('gives the words about iCloud their own place after Posted, and leaves the grade alone', () => {
  const video = { ...videos.find(({ id }) => id === 'long')!, state: 'posted' as const };
  const shown = (cloud: string | null, isSelected: boolean | null = null) => {
    const { container } = render(
      <VideoRow
        {...{ video, cloud, isSelected }}
        hasClimb
        stillOf={() => null}
        gradeOf={() => <>V5</>}
        onOpen={vi.fn()}
        onSelect={vi.fn()}
      />,
    );
    return [...container.querySelectorAll('i, b, p')].map(({ textContent }) => textContent);
  };
  expect(shown('iCloud · 42%')).toEqual(['V5', 'Send · 45° · 0:41', 'Posted', 'iCloud · 42%']);
  expect(shown('iCloud · 42%', false)).toEqual(['V5', 'Send · 45° · 0:41', 'Posted', 'In iCloud']);
  expect(shown(null)).toEqual(['V5', 'Send · 45° · 0:41', 'Posted']);
});
