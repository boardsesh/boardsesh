// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { STORY_PAD_CLIMBER_UP } from '../../../dev/fixtures/comp-console';

type Children = { children?: ReactNode };
type Styled = Children & { style?: unknown; testID?: string; accessibilityLabel?: string };

function flatten(style: unknown): Record<string, unknown> {
  if (Array.isArray(style)) {
    return Object.assign({}, ...style.map(flatten));
  }
  return style && typeof style === 'object' ? (style as Record<string, unknown>) : {};
}

vi.mock('react-native', () => ({
  View: ({ children, style, testID, accessibilityLabel }: Styled) =>
    createElement(
      'div',
      { 'data-testid': testID, 'aria-label': accessibilityLabel, 'data-style': JSON.stringify(flatten(style)) },
      children,
    ),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => (options ? `${key} ${JSON.stringify(options)}` : key),
  }),
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({
    systemColors: { label: 'LABEL', tertiaryLabel: 'TERTIARY', secondaryBackground: 'BG' },
    brandColors: { primary: 'VIOLET', warning: 'ORANGE' },
  }),
}));
vi.mock('../../../theme/tokens', () => ({
  spacing: new Proxy({}, { get: () => 8 }),
  borderRadius: new Proxy({}, { get: () => 8 }),
}));
vi.mock('../../Text', () => ({ Text: ({ children }: Children) => createElement('span', null, children) }));
vi.mock('../../StatusPill', () => ({
  StatusPill: ({ label }: { label: string }) => createElement('span', null, label),
}));
vi.mock('../../Button', () => ({ Button: () => null }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../CompRowMenu', () => ({ useCompRowMenu: () => ({ accessory: null }) }));

import { UpNowCard } from '../../comp-console/JudgePadParts';
import { CompLives } from '../CompLives';

afterEach(cleanup);

function discs(container: HTMLElement): Array<Record<string, unknown>> {
  const row = container.querySelector('[aria-label]');
  return [...(row?.children ?? [])].map((disc) => JSON.parse(disc.getAttribute('data-style') ?? '{}'));
}

describe('CompLives', () => {
  it('fills a disc per life left and rings each life lost, all in the label colour', () => {
    const { container } = render(createElement(CompLives, { lives: { left: 1, total: 3 }, size: 12 }));
    const drawn = discs(container);
    expect(drawn.map((disc) => disc.backgroundColor)).toEqual(['LABEL', 'transparent', 'transparent']);
    expect(drawn.every((disc) => disc.borderColor === 'LABEL')).toBe(true);
    expect(screen.getByLabelText('climber.livesA11y {"left":1,"total":3}')).toBeTruthy();
  });

  it('is what the judge pad draws: the same discs and colour as the Comp screen and the TV', () => {
    const { container } = render(
      createElement(UpNowCard, { entrant: STORY_PAD_CLIMBER_UP.upNow, emptyLine: '', onWithdraw: vi.fn() }),
    );
    const lives = screen.getByTestId('judge-pad-lives');
    expect(lives.getAttribute('aria-label')).toMatch(/^climber\.livesA11y /);
    const colours = [...lives.children].map((disc) => JSON.parse(disc.getAttribute('data-style') ?? '{}'));
    expect(colours.length).toBeGreaterThan(0);
    for (const disc of colours) {
      expect(disc.borderColor).toBe('LABEL');
      expect(['LABEL', 'transparent']).toContain(disc.backgroundColor);
    }
    expect(container.innerHTML).not.toContain('VIOLET');
  });
});
