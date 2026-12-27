// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ReviewGroup } from '../../../lib/attempts/review-groups';
import { ClimbHeadingView, type ClimbHeadingProps } from '../ClimbHeading';
import { ReviewGroupHeader } from '../ReviewGroupHeader';

type Box = { children?: ReactNode; style?: unknown; testID?: string };

const { screenSize } = vi.hoisted(() => ({ screenSize: { width: 402, fontScale: 1 } }));
const flat = (style: unknown): Record<string, unknown> => Object.assign({}, ...[style].flat(3).filter(Boolean));
vi.mock('react-native', () => ({
  View: ({ children, style }: Box) => <div data-style={JSON.stringify(flat(style))}>{children}</div>,
  useWindowDimensions: () => screenSize,
  Platform: { OS: 'android', select: (options: { default?: unknown }) => options.default },
  StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ i18n: { language: 'en-US' }, t: (key: string) => key }),
}));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../ClimbListThumbnail', () => ({ ClimbListThumbnail: () => null }));
vi.mock('../use-project-climb', () => ({ useProjectClimb: () => ({}) }));
vi.mock('../../../hooks/use-display-grade', () => ({ useDisplayGrade: () => ({}) }));
vi.mock('../../Text', () => ({
  Text: ({ children, numberOfLines, style }: Box & { numberOfLines?: number }) => (
    <span data-lines={numberOfLines} data-style={JSON.stringify(flat(style))}>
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

const styleOf = (element: Element | null) =>
  JSON.parse(element?.getAttribute('data-style') ?? '{}') as Record<string, unknown>;
const Heading = ({ detail, isLarge }: ClimbHeadingProps) => (
  <ClimbHeadingView
    name="A long name"
    grade={{ label: 'V14', color: 'red' }}
    detail={detail}
    isLarge={isLarge}
    picture={null}
  />
);
const clip = { id: 'a', filmedMs: 0, addedAt: 0, durationMs: 23_000, width: 9, height: 16, bytes: 1 };
const group = {
  key: 'a',
  project: { climbName: 'A long name', angle: 40, tickUuid: null },
  clips: [{ clip }],
  evidence: null,
} as unknown as ReviewGroup;

it.each([
  [1.118, 'row', undefined],
  [1.235, 'column', 'wrap'],
  [3.571, 'column', 'wrap'],
])('at text size %s puts the climb and Change in a %s', (fontScale, direction, wrap) => {
  screenSize.fontScale = fontScale;
  render(<ReviewGroupHeader group={group} disabled={false} onChange={vi.fn()} Heading={Heading} />);
  expect(styleOf(screen.getByTestId('review-group')).flexDirection).toBe(direction);
  const name = screen.getByText('A long name');
  expect(name.dataset.lines).toBe('2');
  expect(styleOf(name.parentElement).flexWrap).toBe(wrap);
  // A grade is never cut, beside the name or under it.
  expect(styleOf(screen.getByText('V14')).flexShrink).toBe(0);
});
