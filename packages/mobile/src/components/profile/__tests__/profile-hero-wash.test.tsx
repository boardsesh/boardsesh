// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { createElement, type ComponentProps, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { Theme } from '../../../providers/theme-provider';

const theme = vi.hoisted(() => ({ current: null as Theme | null }));

vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  useWindowDimensions: () => ({ fontScale: 1 }),
}));
vi.mock('expo-linear-gradient', () => ({
  LinearGradient: () => createElement('div', { 'data-testid': 'hero-wash' }),
}));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => theme.current }));
vi.mock('../use-profile-format', () => ({
  useProfileFormat: () => ({ t: (key: string) => key, count: String, monthName: String, grade: () => null }),
}));
vi.mock('../../AppMenu', () => ({ AppMenu: () => null }));
vi.mock('../../Avatar', () => ({ Avatar: () => null }));
vi.mock('../../PressableSurface', () => ({ PressableSurface: () => null }));
vi.mock('../../Text', () => ({ Text: () => null }));
vi.mock('../../TextAction', () => ({ TextAction: () => null }));
vi.mock('../../you/PublicProfileHeaderBlock', () => ({ InstagramLink: () => null }));
vi.mock('../ProfileGradePill', () => ({ ProfileGradePill: () => null }));
vi.mock('../ProfileSummaryView', () => ({ PROFILE_STALE_OPACITY: 0.4 }));
vi.mock('../WeeklyVolumeBars', () => ({ WeeklyVolumeBars: () => null }));
vi.mock('../hero-headline', () => ({
  heroCaptionKey: () => null,
  heroTemplateKey: () => 'template',
  heroTemplateValues: () => ({}),
  splitEmphasis: () => [],
}));
vi.mock('../hero-headline-text', () => ({ headlineCaption: () => null, headlineTemplate: () => '' }));

import { makeThemeMock } from '../../../test/theme-mock';
import { ProfileHeroView } from '../ProfileHeroView';

const props = {
  hero: { key: 'allTime.none' },
  totals: { sessions: 0, flashes: 0, hardest: null },
  weekSeries: [],
  consistency: {},
  followers: 0,
  following: 0,
  onSocialPress: () => {},
  scopeMenu: { label: 'All time', actions: [], onSelectIndex: () => {} },
} as unknown as ComponentProps<typeof ProfileHeroView>;

describe('ProfileHeroView wash', () => {
  it('is drawn on Liquid Glass, whose bar it shows through', () => {
    theme.current = makeThemeMock({ variant: 'liquidGlass' });
    expect(render(<ProfileHeroView {...props} />).queryByTestId('hero-wash')).not.toBeNull();
  });

  it('is left out on Material, whose opaque bar would cut it', () => {
    theme.current = makeThemeMock({ variant: 'material' });
    expect(render(<ProfileHeroView {...props} />).queryByTestId('hero-wash')).toBeNull();
  });
});
