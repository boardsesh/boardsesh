// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ScanIssue } from '../../../lib/attempts/read-ending';
import type { ReadClip } from '../../../lib/attempts/review-groups';
import type { Archive } from '../../../lib/attempts/use-archive';
import { ReviewRow } from '../ReviewRow';

type Style = Record<string, unknown>;
type Box = { children?: ReactNode; style?: unknown; testID?: string };
type Words = Box & { numberOfLines?: number; emphasized?: boolean; adjustsFontSizeToFit?: boolean };

const { screenSize, cloud } = vi.hoisted(() => ({
  screenSize: { width: 402, fontScale: 1 },
  cloud: { words: null as string | null },
}));
const flat = (style: unknown): Style => Object.assign({}, ...[style].flat(3).filter(Boolean));
vi.mock('react-native', () => ({
  View: ({ children, style }: Box) => <div data-style={JSON.stringify(flat(style))}>{children}</div>,
  useWindowDimensions: () => screenSize,
  Platform: { OS: 'android', select: (options: { default?: unknown }) => options.default },
  StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: 'en-US' },
    t: (key: string, args?: Record<string, unknown>) => [key, ...Object.values(args ?? {})].join(' '),
  }),
}));
vi.mock('../use-cloud-line', () => ({ useCloudMarkWords: () => cloud.words }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../AttemptStill', () => ({ AttemptStill: () => null }));
vi.mock('../../Text', () => ({
  Text: ({ children, numberOfLines, emphasized, adjustsFontSizeToFit }: Words) => (
    <span data-lines={numberOfLines} data-strong={!!emphasized} data-shrinks={!!adjustsFontSizeToFit}>
      {children}
    </span>
  ),
}));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({ children, style, testID }: Box) => (
    <button data-testid={testID} data-style={JSON.stringify(flat(style))}>
      {children}
    </button>
  ),
}));
afterEach(() => {
  cleanup();
  cloud.words = null;
});

const styleOf = (element: Element | null): Style => JSON.parse(element?.getAttribute('data-style') ?? '{}') as Style;
const show = (fontScale: number, patch: Partial<ReadClip> = {}, width = 402, scanIssue?: ScanIssue) => {
  cleanup();
  Object.assign(screenSize, { width, fontScale });
  const clip = { id: 'a', filmedMs: 0, addedAt: 0, durationMs: 23_000, width: 9, height: 16, bytes: 1 };
  const reading = { clip, project: null, outcome: null, hint: 'send', ...patch } as unknown as ReadClip;
  render(
    <ReviewRow
      archive={{} as Archive}
      reading={reading}
      scanIssue={scanIssue}
      next="send"
      isLast={false}
      disabled={false}
      onOpen={vi.fn()}
      onFlip={vi.fn()}
    />,
  );
  return styleOf(screen.getByTestId('review-row'));
};
const line = (words: string) => screen.getByText(words);

it('shows the full normal-speed length when the suggested trim is off', () => {
  show(1, { playbackMs: 12_000, hint: null });
  expect(line('0:12')).toBeTruthy();
  expect(screen.queryByText('0:23')).toBeNull();
});

it.each([
  [1, 402],
  [1.118, 402],
  [1.118, 393],
  [1.118, 375],
  [1, 320],
])('keeps one line of one height at text size %s on a %s point phone', (fontScale, width) => {
  show(fontScale, {}, width);
  const hinted = styleOf(line('bulk.possibleSend').parentElement);
  // Without room for both, the hint wraps onto the visible line and the clock leaves it whole.
  expect(hinted).toMatchObject({ flexWrap: 'wrap', alignContent: 'flex-end', overflow: 'hidden' });
  expect(line('0:23 ·').parentElement).toBe(line('bulk.possibleSend').parentElement);
  expect(line('bulk.possibleSend').dataset).toMatchObject({ lines: '1', shrinks: 'false' });
  show(fontScale, { hint: null }, width);
  expect(styleOf(line('0:23').parentElement)).toEqual(hinted);
});

const row = () => styleOf(screen.getByTestId('review-row').parentElement);
const time = () => screen.getByTestId('review-row').querySelector('span')!;

// Every size iOS has, from xSmall to AX5.
it.each([
  [0.823, 'row'],
  [0.882, 'row'],
  [0.941, 'row'],
  [1, 'row'],
  [1.118, 'row'],
  [1.235, 'column'],
  [1.353, 'column'],
  [1.786, 'column'],
  [2.143, 'column'],
  [2.643, 'column'],
  [3.143, 'column'],
  [3.571, 'column'],
])('at text size %s lays the label out in a %s and never breaks the time', (fontScale, direction) => {
  const open = show(fontScale);
  expect(row().flexDirection).toBe(direction);
  expect(time().dataset.lines).toBe('1');
  if (direction === 'row') {
    expect(open.flex).toBe(1);
    return;
  }
  // Nothing in the column may shrink or stretch down, or the words lose their height.
  expect(open).toMatchObject({ alignSelf: 'stretch', flexDirection: 'row' });
  expect(open.flex).toBeUndefined();
  expect(time().dataset.shrinks).toBe('true');
  const hint = line('bulk.possibleSend');
  expect(hint.dataset.lines).toBeUndefined();
  expect(styleOf(hint.parentElement).height).toBeUndefined();
  expect(line('0:23').parentElement).toBe(hint.parentElement);
});

it('also stacks where a narrow phone leaves no room at a smaller size', () => {
  show(1.118, {}, 375);
  expect(row().flexDirection).toBe('column');
  show(1.118, {}, 393);
  expect(row().flexDirection).toBe('row');
});

it('only stresses the check on a video without a label', () => {
  show(1, { hint: 'check' });
  expect(line('bulk.checkFinish').dataset.strong).toBe('true');
  show(1, { hint: 'check', outcome: 'send' });
  expect(line('bulk.checkFinish').dataset.strong).toBe('false');
});

it.each([1, 1.25])('keeps the check and the previous cloud miss distinct from a live download at %s', (scale) => {
  const logged = { hint: 'check', outcome: 'send' } as const;
  cloud.words = 'iCloud · 42%';
  show(scale, logged, 375, 'cloud');
  expect(screen.getByText(/iCloud · 42%/)).toBeTruthy();
  expect(screen.queryByText(/bulk.neededCloud/)).toBeNull();
  cloud.words = null;
  show(scale, logged, 375, 'cloud');
  expect(line('bulk.checkFinish')).toBeTruthy();
  expect(screen.getByText(/bulk.neededCloud/)).toBeTruthy();
  expect(screen.queryByText(/cloud.inCloud/)).toBeNull();
});

it('says how it stands with iCloud on the line it has, unless the label needs a look', () => {
  show(1, { hint: null });
  const height = styleOf(line('0:23').parentElement);
  cloud.words = 'iCloud · 42%';
  show(1, { hint: null });
  expect(line('iCloud · 42%').parentElement).toBe(line('0:23 ·').parentElement);
  expect(styleOf(line('0:23 ·').parentElement)).toEqual(height);
  expect(line('iCloud · 42%').dataset).toMatchObject({ lines: '1', strong: 'false' });
  show(1);
  expect(screen.queryByText('iCloud · 42%')).toBeNull();
  // Large text has no such line, and still gets no second one for this.
  show(1.25, { hint: null });
  expect(line('0:23 · iCloud · 42%')).toBeTruthy();
});
