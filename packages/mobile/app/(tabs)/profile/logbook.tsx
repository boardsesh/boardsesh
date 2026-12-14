import { StyleSheet, View } from 'react-native';
import { ReadableColumn } from '../../../src/components/ReadableColumn';
import { LogbookTab } from '../../../src/components/you/LogbookTab';
import { useProfile } from '../../../src/lib/graphql/hooks';
import { useTheme } from '../../../src/providers/theme-provider';

/**
 * Your full Logbook, pushed from the one-scroll Profile's See all (`profile-summary` flag). The
 * layout gives it an opaque header, so the list's filters lay out below the bar.
 */
export default function ProfileLogbookScreen() {
  const { systemColors } = useTheme();
  const { data: profile } = useProfile();

  return (
    <View style={[styles.container, { backgroundColor: systemColors.background }]}>
      <ReadableColumn style={styles.container}>
        <LogbookTab userId={profile?.id} topInset={0} viewerIsOwner />
      </ReadableColumn>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
});
