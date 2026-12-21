import { StyleSheet, View } from 'react-native';
import type { Comp } from '@boardsesh/graphql/operations';
import { STORY_COMP_UPCOMING } from '../../dev/fixtures/comp-live';
import type { StoryModule } from '../../dev/stories/types';
import { useTheme } from '../../providers/theme-provider';
import { CompJoinSheet } from './CompJoinSheet';

// "I'm in" (epic #8916, slices 7 and 8): category, division, the name for the
// gym's screens, whether it shows, and the one line that says what joining
// means. Join sits in the top bar.

const noop = () => {};

type CompCategory = Comp['categories'][number];

const OPEN = STORY_COMP_UPCOMING.comp.categories[0];
const YOUTH_NIGHT: CompCategory = {
  ...OPEN,
  uuid: 'story-category-youth',
  name: 'Youth night',
  position: 2,
  angle: 35,
};

function Sheet({
  categories,
  initialScreenName,
  error = null,
}: {
  categories: CompCategory[];
  initialScreenName: string;
  error?: string | null;
}) {
  const { systemColors } = useTheme();
  return (
    <View style={[styles.fill, { backgroundColor: systemColors.background }]}>
      <CompJoinSheet
        visible
        onClose={noop}
        categories={categories}
        initialScreenName={initialScreenName}
        onJoin={noop}
        joining={false}
        error={error}
      />
    </View>
  );
}

const stories: StoryModule = {
  title: 'Comps / Join sheet',
  stories: {
    consent: {
      name: "I'm in: two categories, divisions and the consent line",
      layout: 'fullscreen',
      render: () => <Sheet categories={[OPEN, YOUTH_NIGHT]} initialScreenName="Ana Petrović" />,
    },
    nameTooLong: {
      name: 'A name over 16 characters',
      layout: 'fullscreen',
      render: () => <Sheet categories={[OPEN]} initialScreenName="Anastasia Petrović-Lund" />,
    },
    noCategory: {
      name: 'No category takes entries',
      layout: 'fullscreen',
      render: () => <Sheet categories={[]} initialScreenName="Ana" />,
    },
  },
};
export default stories;

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
