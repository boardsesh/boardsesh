// The Logbook as its own pushed screen (#8682): `/users/[userId]/logbook`,
// pushed onto whichever tab's stack opened it, so back returns there and the
// tab bar stays. It works for your own logbook and for another climber's.
//
// Route params, all optional and all checked (`parseLogbookRouteScope`):
//   period=month|year|allTime, month=YYYY-MM, year=YYYY, boardType, layoutId
//     — the scope it opens on, as removable When and Board filters, this visit only;
//   source=profile_card|profile_bar|deep_link|other — for `Logbook Opened`.

import { logbookOpened } from '@boardsesh/analytics';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { useStoredUserId } from '../../hooks/use-current-user-id';
import { track } from '../../lib/analytics';
import { useProfile } from '../../lib/graphql/hooks';
import { useAuth } from '../../providers/auth-provider';
import { useTheme } from '../../providers/theme-provider';
import { ActivityIndicator } from '../ActivityIndicator';
import { LogbookScreenBody } from './LogbookScreenBody';
import { logbookScreenOptions } from './LogbookScreenView';
import { LogbookVisibilityGate } from './LogbookVisibilityGate';
import { parseLogbookRouteScope, type LogbookRouteParams } from './logbook-route-params';

/**
 * Whether the viewer owns the logbook at `userId`. The profile is the fresher
 * answer but needs the network; the id on the device answers offline, so your
 * own logbook still opens as yours with no signal. Display only: the server
 * decides what an edit may change.
 */
function useLogbookOwnership(userId: string | undefined) {
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const { data: profile } = useProfile({ enabled: isAuthenticated });
  const stored = useStoredUserId(isAuthenticated && !profile?.id);
  const viewerId = profile?.id ?? stored.userId;
  // Not while the session is still restoring (a cold deep link): signed out
  // until then would open your own logbook as a stranger's and report it so.
  const known = !authLoading && (!isAuthenticated || !!profile?.id || !stored.isLoading);
  return { known, own: known && !!userId && viewerId === userId };
}

export function LogbookScreen() {
  const params = useLocalSearchParams<LogbookRouteParams & { userId: string }>();
  const userId = typeof params.userId === 'string' ? params.userId : undefined;
  // Read once: a scope opens the screen, it does not follow later param changes.
  const [scope] = useState(() => parseLogbookRouteScope(params));
  const { known, own } = useLogbookOwnership(userId);
  const { t } = useTranslation('you');
  const { systemColors } = useTheme();
  const title = t('tabs.logbook');
  // Over the spinner and placards too; the body adds the search field.
  const screenOptions = useMemo(() => logbookScreenOptions(title), [title]);

  // Once per visit, as soon as ownership is known; never a user id.
  const openedRef = useRef(false);
  useEffect(() => {
    if (!known || openedRef.current) {
      return;
    }
    openedRef.current = true;
    const { name, properties } = logbookOpened({ source: scope.source, own });
    track(name, properties);
  }, [known, own, scope.source]);

  const renderContent = () => {
    if (!known || !userId) {
      return (
        <View style={[styles.centred, { backgroundColor: systemColors.background }]}>
          <ActivityIndicator size="large" />
        </View>
      );
    }
    // Keyed on ownership: the Logbook reads whether to save its filters once,
    // at mount, so a late flip remounts it rather than switching mid-visit.
    const body = <LogbookScreenBody key={own ? 'own' : 'other'} userId={userId} own={own} preset={scope.preset} />;
    // Your own logbook opens whatever your privacy; another climber's follows theirs.
    return own ? body : <LogbookVisibilityGate userId={userId}>{body}</LogbookVisibilityGate>;
  };

  return (
    <>
      <Stack.Screen options={screenOptions} />
      {renderContent()}
    </>
  );
}

const styles = StyleSheet.create({
  centred: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
