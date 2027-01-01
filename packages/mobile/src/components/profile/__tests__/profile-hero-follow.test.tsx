// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

type Props = Record<string, unknown> & { children?: ReactNode; testID?: string };

vi.mock('react-native', () => ({
  View: ({ children, testID, style }: Props & { style?: { flexDirection?: string } }) =>
    createElement('div', { 'data-testid': testID, 'data-direction': style?.flexDirection }, children),
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
  useWindowDimensions: () => ({ fontScale: 1 }),
}));
vi.mock('expo-linear-gradient', () => ({ LinearGradient: () => null }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));
vi.mock('../../../theme/colors', () => ({ withAlpha: (color: string) => color }));
vi.mock('../../../theme/tokens', () => ({ spacing: {} }));
vi.mock('../../AppMenu', () => ({ AppMenu: () => null }));
vi.mock('../../Avatar', () => ({ Avatar: () => null }));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({ children, onPress }: Props & { onPress?: () => void }) =>
    createElement('button', { onClick: onPress }, children),
}));
vi.mock('../../Text', () => ({
  Text: ({ children, testID }: Props) => createElement('span', { 'data-testid': testID }, children),
}));
vi.mock('../../TextAction', () => ({ TextAction: () => null }));
vi.mock('../../you/PublicProfileHeaderBlock', () => ({ InstagramLink: () => null }));
vi.mock('../hero-headline', () => ({
  heroCaptionKey: () => null,
  heroTemplateKey: () => 'template',
  heroTemplateValues: () => ({}),
  splitEmphasis: () => [{ text: 'Headline', tone: 'loud' }],
}));
vi.mock('../hero-headline-text', () => ({ headlineCaption: () => '', headlineTemplate: () => 'Headline' }));
vi.mock('../hero-layout', () => ({ heroStatsStack: () => false }));
vi.mock('../ProfileGradePill', () => ({ ProfileGradePill: () => null }));
vi.mock('../ProfileSummaryView', () => ({ PROFILE_STALE_OPACITY: 0.5 }));
vi.mock('../recap/recap-entry', () => ({ recapLinkLabel: () => '' }));
vi.mock('../WeeklyVolumeBars', () => ({ WeeklyVolumeBars: () => null }));
vi.mock('../use-profile-format', () => ({
  useProfileFormat: () => ({ t: (key: string) => key, count: String, monthName: String, grade: () => null }),
}));

import { ProfileHeroView, type ProfileHeroViewProps } from '../ProfileHeroView';

afterEach(cleanup);

it('gives Follow its own line so the full-width button cannot collapse beside the name', () => {
  const props: ProfileHeroViewProps = {
    hero: { key: 'month.some' } as unknown as ProfileHeroViewProps['hero'],
    totals: { sessions: 3, flashes: 1, hardest: null },
    weekSeries: [],
    consistency: {} as ProfileHeroViewProps['consistency'],
    followers: 38,
    following: 12,
    onSocialPress: () => {},
    perspective: 'other',
    scopeMenu: {} as ProfileHeroViewProps['scopeMenu'],

    identity: { name: 'Priya Raman', action: <button>Follow</button> },
  };
  render(<ProfileHeroView {...props} />);
  const follow = screen.getByRole('button', { name: 'Follow' });
  expect(screen.getByText('Priya Raman').closest('[data-direction="row"]')).not.toBeNull();
  expect(follow.closest('[data-direction="row"]')).toBeNull();
});
