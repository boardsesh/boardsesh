import { StyleSheet, View } from 'react-native';
import { ReadableColumn } from '../../../src/components/ReadableColumn';
import { SessionsTab } from '../../../src/components/you/SessionsTab';
import { useProfile } from '../../../src/lib/graphql/hooks';
import { useTheme } from '../../../src/providers/theme-provider';

/**
 * All your sessions, pushed from the one-scroll Profile's See all (`profile-summary` flag). The
 * layout gives it an opaque header, so the first row lays out below the bar.
 */
export default function ProfileSessionsScreen() {
  const { systemColors } = useTheme();
  const { data: profile } = useProfile();

  return (
    <View style={[styles.container, { backgroundColor: systemColors.background }]}>
      <ReadableColumn style={styles.container}>
        <SessionsTab userId={profile?.id} topInset={0} />
      </ReadableColumn>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
});
