// A card's own buttons at its trailing edge. The XXXL story is every state on
// one page, for a capture with the simulator's content size set
// (`xcrun simctl ui <device> content_size extra-extra-extra-large`): from font
// scale 1.3 the buttons stack, each the card's full width, primary on top.
import { StyleSheet, View } from 'react-native';
import type { StoryModule } from '../dev/stories/types';
import { StoryPage, StoryPageLabel } from '../dev/stories/StoryPage';
import { spacing } from '../theme/tokens';
import { Card } from './Card';
import { CardActionRow, type CardAction } from './CardActionRow';
import { Text } from './Text';

const noop = () => {};

type SampleCard = { title: string; body: string; primary: CardAction; secondary?: CardAction };

const ONE_ACTION: SampleCard = {
  title: 'Find boards near you',
  body: 'Share your location once and Boardsesh lists the walls you can climb on today.',
  primary: { title: 'Use my location', onPress: noop, size: 'small' },
};

const TWO_ACTIONS: SampleCard = {
  title: 'Missing your Kilter sends?',
  body: "Signing in didn't connect your Kilter account. Link it to start syncing your sends.",
  primary: { title: 'Link my Kilter account', onPress: noop },
  secondary: { title: 'Not now', variant: 'text', onPress: noop },
};

const LONG_GERMAN: SampleCard = {
  title: 'Hol dir dein MoonBoard-Routenbuch',
  body: 'Fordere deine Daten bei MoonBoard an und importier die Datei hier, um dein Routenbuch zu übertragen.',
  primary: { title: 'Mein MoonBoard-Routenbuch importieren', onPress: noop },
  secondary: { title: 'Jetzt nicht', variant: 'text', onPress: noop },
};

function SampleCardView({ card }: { card: SampleCard }) {
  return (
    <View style={styles.inset}>
      <Card>
        <View style={styles.content}>
          <Text variant="headline">{card.title}</Text>
          <Text variant="subheadline" tone="secondary">
            {card.body}
          </Text>
          <CardActionRow primary={card.primary} secondary={card.secondary} style={styles.actions} />
        </View>
      </Card>
    </View>
  );
}

function Page({ cards }: { cards: readonly { label: string; card: SampleCard }[] }) {
  return (
    <StoryPage ground="plain">
      {cards.map(({ label, card }) => (
        <View key={label}>
          <StoryPageLabel>{label}</StoryPageLabel>
          <SampleCardView card={card} />
        </View>
      ))}
    </StoryPage>
  );
}

const styles = StyleSheet.create({
  inset: { paddingHorizontal: spacing[4], paddingTop: spacing[2] },
  content: { gap: spacing[2] },
  actions: { marginTop: spacing[2] },
});

const stories: StoryModule = {
  title: 'Velvet / Card action row',
  stories: {
    oneAction: {
      name: 'One action',
      layout: 'fullscreen',
      render: () => <Page cards={[{ label: 'One small button', card: ONE_ACTION }]} />,
    },
    twoActions: {
      name: 'Two actions',
      layout: 'fullscreen',
      render: () => <Page cards={[{ label: 'Primary and a quiet Not now', card: TWO_ACTIONS }]} />,
    },
    longGermanLabel: {
      name: 'Long German label',
      layout: 'fullscreen',
      render: () => <Page cards={[{ label: 'Too long to share a line: stacked', card: LONG_GERMAN }]} />,
    },
    xxxl: {
      name: 'XXXL (set the simulator text size)',
      layout: 'fullscreen',
      render: () => (
        <Page
          cards={[
            { label: 'One action', card: ONE_ACTION },
            { label: 'Two actions', card: TWO_ACTIONS },
            { label: 'Long German label', card: LONG_GERMAN },
          ]}
        />
      ),
    },
  },
};
export default stories;
