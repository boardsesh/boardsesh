// @vitest-environment jsdom
// The follower line's rung (#8409): "38 followers · 12 following · Rung 6",
// quiet text after the two counts and not a button. No rung, or a rung under
// 1, draws no run; your own invite line ("Find your crew") never carries one.
import enContributions from '@boardsesh/i18n/locales/en-US/contributions.json';
import { cleanup, render, screen } from '@testing-library/react';
import i18next from 'i18next';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

type Props = Record<string, unknown> & { children?: ReactNode; testID?: string };

const i18n = vi.hoisted(() => ({ t: (key: string, _options?: Record<string, unknown>): string => key }));

vi.mock('react-native', () => ({
  View: ({ children, testID, style }: Props & { style?: { flexDirection?: string } }) =>
    createElement('div', { 'data-testid': testID, 'data-direction': style?.flexDirection }, children),
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
  useWindowDimensions: () => ({ fontScale: 1 }),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: i18n.t, i18n: { language: 'en-US' } }),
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
  useProfileFormat: () => ({
    t: (key: string, options?: { count?: number }) => {
      const counts: Record<string, string> = {
        'mobile.social.followerCount': 'followers',
        'mobile.social.followingCount': 'following',
      };
      return counts[key] ? `${options?.count} ${counts[key]}` : key;
    },
    count: String,
    monthName: String,
    grade: () => null,
  }),
}));

import { ProfileHeroView, type ProfileHeroViewProps } from '../ProfileHeroView';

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

function renderHero(overrides: Partial<ProfileHeroViewProps>) {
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
    identity: { name: 'Priya Raman' },
    ...overrides,
  };
  return render(createElement(ProfileHeroView, props));
}

it('gives Follow its own line so the full-width button cannot collapse beside the name', () => {
  renderHero({ identity: { name: 'Priya Raman', action: <button>Follow</button> } });
  const follow = screen.getByRole('button', { name: 'Follow' });
  expect(screen.getByText('Priya Raman').closest('[data-direction="row"]')).not.toBeNull();
  expect(follow.closest('[data-direction="row"]')).toBeNull();
});

describe('ProfileHeroView rung run', () => {
  it('ends the follower line with "· Rung 6", outside the two buttons', () => {
    const { container } = renderHero({ rung: 6 });
    const run = screen.getByTestId('profile-hero-rung');
    expect(run.textContent).toBe(' · Rung 6');
    expect(run.closest('button')).toBeNull();
    expect(container.textContent).toContain('38 followers · 12 following · Rung 6');
  });

  it('draws no run with no rung, a null rung or a rung under 1', () => {
    renderHero({});
    expect(screen.queryByTestId('profile-hero-rung')).toBeNull();
    cleanup();
    renderHero({ rung: null });
    expect(screen.queryByTestId('profile-hero-rung')).toBeNull();
    cleanup();
    renderHero({ rung: 0 });
    expect(screen.queryByTestId('profile-hero-rung')).toBeNull();
  });

  it('runs on your own counts too, but never on the invite line', () => {
    renderHero({ perspective: 'self', identity: undefined, rung: 4 });
    expect(screen.getByTestId('profile-hero-rung').textContent).toBe(' · Rung 4');
    cleanup();
    renderHero({ perspective: 'self', identity: undefined, followers: 0, following: 0, rung: 4 });
    expect(screen.queryByTestId('profile-hero-rung')).toBeNull();
  });
});
