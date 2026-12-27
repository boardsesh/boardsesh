// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ReadClip } from '../../../lib/attempts/review-groups';
import type { Archive } from '../../../lib/attempts/use-archive';
import { ReviewRow } from '../ReviewRow';

type Style = Record<string, unknown>;
type Box = { children?: ReactNode; style?: unknown; testID?: string };
type Words = Box & { numberOfLines?: number; emphasized?: boolean; adjustsFontSizeToFit?: boolean };

const { screenSize } = vi.hoisted(() => ({ screenSize: { width: 402, fontScale: 1 } }));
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
afterEach(cleanup);

const styleOf = (element: Element | null): Style => JSON.parse(element?.getAttribute('data-style') ?? '{}') as Style;
const show = (fontScale: number, patch: Partial<ReadClip> = {}, width = 402) => {
  cleanup();
  Object.assign(screenSize, { width, fontScale });
  const clip = { id: 'a', filmedMs: 0, addedAt: 0, durationMs: 23_000, width: 9, height: 16, bytes: 1 };
  const reading = { clip, project: null, outcome: null, hint: 'send', ...patch } as unknown as ReadClip;
  render(
    <ReviewRow
      archive={{} as Archive}
      reading={reading}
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

it.each([
  [1, 402],
  [1.118, 402],
  [1.353, 402],
  [1.235, 375],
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

it.each([1.786, 3.571])('stacks the row at text size %s and gives the hint its own lines', (fontScale) => {
  // A basis the label still fits beside would never wrap.
  expect(show(fontScale).flexBasis).toBe('100%');
  expect(styleOf(screen.getByTestId('review-row').parentElement).flexWrap).toBe('wrap');
  const hint = line('bulk.possibleSend');
  expect(hint.dataset.lines).toBeUndefined();
  expect(styleOf(hint.parentElement).height).toBeUndefined();
  expect(line('0:23').dataset.lines).toBeUndefined();
});

it('puts the label beside the words when there is room', () => {
  expect(show(1).flexBasis).toBe(150);
  expect(show(1.235, {}, 375).flexBasis).toBe('100%');
});

it('only stresses the check on a video without a label', () => {
  show(1, { hint: 'check' });
  expect(line('bulk.checkFinish').dataset.strong).toBe('true');
  show(1, { hint: 'check', outcome: 'send' });
  expect(line('bulk.checkFinish').dataset.strong).toBe('false');
});
