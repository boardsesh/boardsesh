import { StyleSheet, View } from 'react-native';
import { STORY_COMP_CATEGORY } from '../../dev/fixtures/comps';
import type { StoryModule } from '../../dev/stories/types';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { InsetGroupedActionRow } from '../InsetGroupedActionRow';
import { CompFootnote, CompGroup } from './CompFormParts';
import { CompRosterView, type RosterPermissions } from './CompRosterView';

const noop = () => {};

const DIVISION_NAMES = new Map(STORY_COMP_CATEGORY.divisions.map((division) => [division.uuid, division.name]));
const HOST: RosterPermissions = { canCheckIn: true, canEdit: true, canRemove: true, canShowClaimCode: true };
const JUDGE: RosterPermissions = { canCheckIn: true, canEdit: false, canRemove: false, canShowClaimCode: true };

function Roster({ permissions, empty = false }: { permissions: RosterPermissions; empty?: boolean }) {
  const { systemColors } = useTheme();
  const entrants = empty ? [] : STORY_COMP_CATEGORY.entrants;
  const header = (
    <View style={styles.header}>
      {permissions.canEdit ? (
        <CompGroup footnote="The running order is the order climbers try each climb.">
          <InsetGroupedActionRow label="Add a climber" icon="person.badge.plus" onPress={noop} />
          <InsetGroupedActionRow label="Paste a list" icon="edit" onPress={noop} />
          {entrants.length > 1 ? (
            <InsetGroupedActionRow label="Shuffle running order" icon="shuffle" onPress={noop} />
          ) : null}
        </CompGroup>
      ) : null}
      {entrants.length > 0 ? <CompFootnote>5 climbers · 2 checked in</CompFootnote> : null}
    </View>
  );
  return (
    <View style={[styles.flex, { backgroundColor: systemColors.background }]}>
      <CompRosterView
        entrants={entrants}
        divisionNames={DIVISION_NAMES}
        permissions={permissions}
        onAction={noop}
        header={header}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  header: { paddingHorizontal: spacing[4], paddingBottom: spacing[4], gap: spacing[2] },
});

const stories: StoryModule = {
  title: 'Comp setup / Roster',
  stories: {
    host: {
      name: 'Host: five climbers in running order',
      layout: 'fullscreen',
      render: () => <Roster permissions={HOST} />,
    },
    judge: {
      name: 'Judge: check in and no-show only',
      layout: 'fullscreen',
      render: () => <Roster permissions={JUDGE} />,
    },
    empty: { name: 'Host, no climbers yet', layout: 'fullscreen', render: () => <Roster permissions={HOST} empty /> },
  },
};
export default stories;
