// The referrals Achievements card with the Community builder bar (#8409 PR 8),
// drawn by the shipped PersonalProgress over fixture dashboards. No network.
// "See your points" opens the real Your points screen.

import type { ReferralCounts, ReferralDashboard } from '@boardsesh/shared-schema/referrals';
import { StyleSheet, View } from 'react-native';
import type { StoryModule } from '../../dev/stories/types';
import { StoryPage, StoryPageLabel } from '../../dev/stories/StoryPage';
import { spacing } from '../../theme/tokens';
import { PersonalProgress } from './ReferralProgress';

/** Past the 5-signup floor, so every count shows. */
const COUNTED: ReferralCounts = { signup: 8, activation: 4, retention: 2, contributors: 2 };

function dashboard(counts: ReferralCounts, contributorPoints: boolean): ReferralDashboard {
  return {
    name: 'chalkfox42',
    username: 'chalkfox42',
    counts,
    reminders: false,
    celebrations: true,
    deals: [],
    contributorPoints,
  };
}

function Card({ label, dashboard: shown }: { label: string; dashboard: ReferralDashboard }) {
  return (
    <>
      <StoryPageLabel>{label}</StoryPageLabel>
      <View style={styles.card}>
        <PersonalProgress dashboard={shown} />
      </View>
    </>
  );
}

function story(name: string, cards: readonly { label: string; dashboard: ReferralDashboard }[]) {
  return {
    name,
    layout: 'fullscreen' as const,
    render: () => (
      <StoryPage ground="grouped">
        {cards.map((card) => (
          <Card key={card.label} label={card.label} dashboard={card.dashboard} />
        ))}
      </StoryPage>
    ),
  };
}

const stories: StoryModule = {
  title: 'Referrals / Community builder',
  stories: {
    partway: story('Points on: 2 of 3 invites earning points', [
      { label: 'Two invites earning points', dashboard: dashboard(COUNTED, true) },
    ]),
    unlocked: story('Points on: Community builder unlocked', [
      { label: 'Four invites earning points', dashboard: dashboard({ ...COUNTED, contributors: 4 }, true) },
    ]),
    belowFloor: story('Points on: under 5 signups, counts hidden', [
      {
        label: 'Three signups',
        dashboard: dashboard({ signup: 3, activation: null, retention: null, contributors: null }, true),
      },
    ]),
    pointsOff: story('Points off: no bar, the placeholder line', [
      { label: 'Server flag off', dashboard: dashboard(COUNTED, false) },
    ]),
  },
};

export default stories;

const styles = StyleSheet.create({
  card: { gap: spacing[4], paddingHorizontal: spacing[4] },
});
