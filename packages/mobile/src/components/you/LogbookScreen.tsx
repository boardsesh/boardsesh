// The Logbook as its own pushed screen (#8682): `/users/[userId]/logbook`,
// pushed onto whichever tab's stack opened it, so back returns there and the
// tab bar stays. It works for your own logbook and for another climber's.
//
// Route params, all optional and all checked (`parseLogbookRouteScope`):
//   period=month|year|allTime, month=YYYY-MM, year=YYYY, boardType, layoutId
//     — the scope it opens on, as removable When and Board filters, this visit only;
//   source=profile_card|profile_bar|deep_link|other — for `Logbook Opened`.
//
// This screen is the one owner of `Logbook Opened`: every way in (the Profile's
// Logbook card and bar button, a month row, an old `?tab=logbook` link) only
// names its source, so each visit is counted once.

import { logbookOpened } from '@boardsesh/analytics';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { track } from '../../lib/analytics';
import { useTheme } from '../../providers/theme-provider';
import { ActivityIndicator } from '../ActivityIndicator';
import { ProfileVisibilityGate } from '../profile/ProfileVisibilityGate';
import { useProfileOwnership } from '../profile/use-profile-ownership';
import { LogbookScreenBody } from './LogbookScreenBody';
import { logbookScreenOptions } from './LogbookScreenView';
import { parseLogbookRouteScope, type LogbookRouteParams } from './logbook-route-params';

export function LogbookScreen() {
  const params = useLocalSearchParams<LogbookRouteParams & { userId: string }>();
  const userId = typeof params.userId === 'string' ? params.userId : undefined;
  // Read once: a scope opens the screen, it does not follow later param changes.
  const [scope] = useState(() => parseLogbookRouteScope(params));
  // Your own logbook opens as yours offline too: the id on the device answers without signal.
  const { known, own } = useProfileOwnership(userId);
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
    return own ? body : <ProfileVisibilityGate userId={userId}>{body}</ProfileVisibilityGate>;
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
