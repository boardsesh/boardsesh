import { Redirect, useLocalSearchParams } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { ActivityIndicator } from '../../../src/components/ActivityIndicator';
import { useProfileViewer } from '../../../src/components/profile/use-profile-ownership';
import { ReadableColumn } from '../../../src/components/ReadableColumn';
import { LogbookTab } from '../../../src/components/you/LogbookTab';
import { useProfile } from '../../../src/lib/graphql/hooks';
import {
  legacyLogbookRouteTarget,
  type LegacyLogbookParams,
} from '../../../src/lib/profile-summary/legacy-profile-link';
import { useProfileSummaryChoice } from '../../../src/lib/profile-summary/use-profile-summary-choice';
import { useTheme } from '../../../src/providers/theme-provider';

/**
 * The first one-scroll build's full Logbook. With the `profile-summary` flag on, an old link here opens
 * the Logbook screen instead, on the scope it named (`legacyLogbookRouteTarget`); the flag off keeps it.
 */
export default function ProfileLogbookRoute() {
  const profileSummary = useProfileSummaryChoice();
  return profileSummary ? <LegacyLogbookRedirect /> : <ProfileLogbookScreen />;
}

function LegacyLogbookRedirect() {
  const { systemColors } = useTheme();
  const params = useLocalSearchParams<LegacyLogbookParams>();
  const target = legacyLogbookRouteTarget(params, useProfileViewer());
  if (target.kind === 'push') {
    return <Redirect href={target.href} />;
  }
  if (target.kind === 'wait') {
    return (
      <View style={[styles.container, styles.centred, { backgroundColor: systemColors.background }]}>
        <ActivityIndicator size="large" />
      </View>
    );
  }
  return <Redirect href="/(tabs)/profile" />;
}

/** The layout gives it an opaque header, so the list's filters lay out below the bar. */
function ProfileLogbookScreen() {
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
  centred: { alignItems: 'center', justifyContent: 'center' },
});
