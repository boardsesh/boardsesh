import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { MONOGRAM_HUES, monogramHueIndexes } from '@boardsesh/velvet-tokens';
import type { StoryModule } from '../dev/stories/types';
import { StoryPage, StoryPageLabel } from '../dev/stories/StoryPage';
import { spacing } from '../theme/tokens';
import { Avatar } from './Avatar';
import { Text } from './Text';
import { AvatarGroup } from './you/AvatarGroup';

const SIZES = [24, 32, 40, 56, 76] as const;

/** Aurora-style setter usernames: separators, camelCase, one word. */
const SETTERS = [
  'crimp_lord',
  'sloper_queen',
  'KilterStudio',
  'dyno.dan',
  'alex',
  'heel-hook-harry',
  'MoonMaster',
  'jb climbs',
] as const;

/** The same name three times in a row: the middle one steps to another hue. */
const REPEATED = [
  { id: 'first', name: 'crimp_lord' },
  { id: 'second', name: 'crimp_lord' },
  { id: 'third', name: 'crimp_lord' },
] as const;

const PARTICIPANTS = [
  { displayName: 'Alex Honnold' },
  { displayName: 'Janja Garnbret' },
  { displayName: 'Toby Roberts' },
  { displayName: 'Sasha DiGiulian' },
  { displayName: 'Adam Ondra' },
];

/** A setter shelf cell: the circle over its name, as Discover lays it out. */
function SetterCell({ name, hueIndex }: { name: string; hueIndex?: number }) {
  return (
    <View style={styles.cell}>
      <Avatar name={name} size={76} fallback="monogram" monogramHueIndex={hueIndex} />
      <Text variant="footnote" numberOfLines={1} style={styles.cellName}>
        {name}
      </Text>
    </View>
  );
}

function InitialsStates() {
  return (
    <StoryPage ground="plain">
      <StoryPageLabel>Initials, no photo</StoryPageLabel>
      <View style={styles.row}>
        {SIZES.map((size) => (
          <Avatar key={size} name="Alex Honnold" size={size} />
        ))}
      </View>
      <StoryPageLabel>One name, no name</StoryPageLabel>
      <View style={styles.row}>
        <Avatar name="Janja" size={40} />
        <Avatar name={null} size={40} />
      </View>
      <StoryPageLabel>In a group, with the +N tile</StoryPageLabel>
      <View style={styles.row}>
        <AvatarGroup participants={PARTICIPANTS} interactive={false} />
      </View>
    </StoryPage>
  );
}

function MonogramStates() {
  const setterHues = useMemo(() => monogramHueIndexes(SETTERS), []);
  const repeatedHues = useMemo(() => monogramHueIndexes(REPEATED.map(({ name }) => name)), []);
  return (
    <StoryPage ground="plain">
      <StoryPageLabel>Setters, neighbours de-duped</StoryPageLabel>
      <View style={styles.wrapRow}>
        {SETTERS.map((name, index) => (
          <SetterCell key={name} name={name} hueIndex={setterHues[index]} />
        ))}
      </View>
      <StoryPageLabel>Same hue twice: the second steps</StoryPageLabel>
      <View style={styles.wrapRow}>
        {REPEATED.map(({ id, name }, index) => (
          <SetterCell key={id} name={name} hueIndex={repeatedHues[index]} />
        ))}
      </View>
      <StoryPageLabel>The eight hues</StoryPageLabel>
      <View style={styles.wrapRow}>
        {MONOGRAM_HUES.map((hue, hueIndex) => (
          <View key={hue} style={styles.swatch}>
            <Avatar name="crimp_lord" size={56} fallback="monogram" monogramHueIndex={hueIndex} />
            <Text variant="caption1" tone="secondary">
              {`${hue}°`}
            </Text>
          </View>
        ))}
      </View>
      <StoryPageLabel>Sizes</StoryPageLabel>
      <View style={styles.row}>
        {SIZES.map((size) => (
          <Avatar key={size} name="crimp_lord" size={size} fallback="monogram" />
        ))}
      </View>
    </StoryPage>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    paddingHorizontal: spacing[4],
  },
  wrapRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[3],
    paddingHorizontal: spacing[4],
  },
  cell: {
    width: 76,
    alignItems: 'center',
    gap: spacing[1],
  },
  cellName: {
    maxWidth: 76,
  },
  swatch: {
    alignItems: 'center',
    gap: spacing[1],
  },
});

const stories: StoryModule = {
  title: 'Velvet / Avatar',
  stories: {
    initials: { name: 'Initials fallback (theme grey)', layout: 'fullscreen', render: () => <InitialsStates /> },
    monograms: { name: 'Setter monograms', layout: 'fullscreen', render: () => <MonogramStates /> },
  },
};
export default stories;
