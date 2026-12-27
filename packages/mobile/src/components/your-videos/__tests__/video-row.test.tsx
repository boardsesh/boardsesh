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
vi.mock('../../Text', () => ({
  Text: ({ children, numberOfLines }: { children?: ReactNode; numberOfLines?: number }) => (
    <p data-lines={numberOfLines}>{children}</p>
  ),
}));
vi.mock('../../ArtRow', () => ({
  // Without a label of its own a screen reader reads the text of the row.
  ArtRow: ({ subtitle, accessibilityLabel, status, keepsStatusOnLine }: ArtRowProps) => (
    <div aria-label={accessibilityLabel}>
      <i data-keeps={keepsStatusOnLine}>{status}</i>
      {subtitle}
    </div>
  ),
}));

import { textStyles } from '../../../theme/typography';
import { native, resetNative } from '../../video-post/__tests__/fake-native';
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
afterEach(() => {
  cleanup();
  resetNative();
});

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

it.each([null, false])(
  'keeps the angle and length of a posted video that is in iCloud (selected: %s)',
  (isSelected) => {
    const video = { ...videos.find(({ id }) => id === 'long')!, state: 'posted' as const };
    for (const cloud of [null, 'iCloud · 42%', 'In iCloud']) {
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
      const words = [...container.querySelectorAll('i, b, p')].map(({ textContent }) => textContent);
      expect(words).toEqual(['V5', 'Send · 45° · 0:41', 'Posted']);
      // A glyph says where it is, and a screen reader has the words for it.
      expect(container.querySelector('[aria-label="In iCloud"]') !== null).toBe(cloud !== null);
      cleanup();
    }
    // The pill has 2 points above and below its words, and is no higher than the line it is on.
    expect(Number(textStyles.caption1.lineHeight) + 4).toBeLessThanOrEqual(Number(textStyles.subheadline.lineHeight));
  },
);

it.each([
  [1, true, 'Send · 40° · 0:20'],
  [1.2, false, 'Send\u00a0· 40°\u00a0· 0:20'],
])('gives the name the width with large text, and starts no line with a dot, at %f', (fontScale, keeps, words) => {
  native.fontScale = fontScale;
  expect(line('send', null)).toBe(words);
  expect(document.querySelector('i')?.getAttribute('data-keeps')).toBe(String(keeps));
});
