// @vitest-environment jsdom
// "How points work" in English: the Invites term names the taper's tiers from
// the price table in force, and an invite that no longer counts is named among
// the ways points are taken back.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import i18next from 'i18next';
import enContributions from '@boardsesh/i18n/locales/en-US/contributions.json';

type Props = { children?: ReactNode; testID?: string };
const i18n = vi.hoisted(() => ({ t: (key: string, _options?: Record<string, unknown>): string => key }));

vi.mock('react-native', () => ({
  View: ({ children, testID }: Props) => createElement('div', { 'data-testid': testID }, children),
  StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: i18n.t, i18n: { language: 'en-US' } }),
}));
vi.mock('../../Text', () => ({ Text: ({ children }: Props) => createElement('p', null, children) }));
vi.mock('../../ModalSheet', () => ({ ModalSheet: () => null }));
vi.mock('../../SheetTopBar', () => ({ SheetTopBar: () => null }));
vi.mock('../../sheet-snap-points', () => ({ MEDIUM_LARGE_SNAP_POINTS: [] }));
vi.mock('../../../theme/tokens', () => ({ spacing: {} }));

import { HowPointsWorkBody } from '../HowPointsWorkSheet';

beforeAll(async () => {
  const instance = i18next.createInstance();
  await instance.init({
    lng: 'en-US',
    resources: { 'en-US': { contributions: enContributions } },
    ns: ['contributions'],
    defaultNS: 'contributions',
    interpolation: { escapeValue: false },
  });
  i18n.t = (key, options) => instance.t(key, options);
});

afterEach(cleanup);

describe('HowPointsWorkBody', () => {
  it('follows the Invites line with the taper: 3 at full points, the next 7 at half', () => {
    const { container } = render(<HowPointsWorkBody />);
    const paragraphs = [...container.querySelectorAll('p')].map((paragraph) => paragraph.textContent);
    const invites = paragraphs.indexOf('Invites');
    expect(paragraphs.slice(invites, invites + 3)).toEqual([
      'Invites',
      'When a climber you invited starts climbing, and again when they come back.',
      'Your first 3 invites each month earn full points, the next 7 earn half, and every one after that earns a little less again.',
    ]);
  });

  it('names an invite that no longer counts among the ways points are taken back', () => {
    render(<HowPointsWorkBody />);
    expect(screen.getByTestId('how-points-work').textContent).toContain('or an invite no longer counts.');
  });
});
