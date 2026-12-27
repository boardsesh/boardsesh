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
      {keepsStatusOnLine ? <i>{status}</i> : null}
      {subtitle}
    </div>
  ),
}));

import { textStyles } from '../../../theme/typography';
import { native, resetNative, styleOf } from '../../video-post/__tests__/fake-native';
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

it.each([null, false])('keeps a posted video that is in iCloud at two lines (selected: %s)', (isSelected) => {
  const video = { ...videos.find(({ id }) => id === 'long')!, state: 'posted' as const };
  const shown = (cloud: string | null) => {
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
    const line = container.querySelector('[data-testid="your-video-line"]');
    const parts = [...container.querySelectorAll('i, b, p')];
    return { words: parts.map(({ textContent }) => textContent), wrap: styleOf(line).flexWrap, last: parts.at(-1) };
  };
  expect(shown(null).words).toEqual(['V5', 'Send · 45° · 0:41', 'Posted']);
  // In place of the angle and the length, and on one line whatever the queue says, so the row is as high as without.
  for (const cloud of ['iCloud · 42%', 'iCloud · Next in line', 'In iCloud']) {
    const { words, wrap, last } = shown(cloud);
    expect(words).toEqual(['V5', 'Send', 'Posted', 'In iCloud']);
    expect([wrap, last?.getAttribute('data-lines')]).toEqual(['nowrap', '1']);
  }
  // The pill has 2 points above and below its words, and is no higher than the line it is on.
  expect(Number(textStyles.caption1.lineHeight) + 4).toBeLessThanOrEqual(Number(textStyles.subheadline.lineHeight));
  native.fontScale = 1.5;
  expect(shown('In iCloud').wrap).toBe('wrap');
});
