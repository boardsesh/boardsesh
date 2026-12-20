import { useLocalSearchParams, useNavigation } from 'expo-router';
import { useEffect, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { ActivityIndicator } from '../ActivityIndicator';
import { ReadableColumn } from '../ReadableColumn';
import { ProfileClimbsTab } from '../you/ProfileClimbsTab';
import { SessionsTab } from '../you/SessionsTab';
import { ProfileVisibilityGate } from './ProfileVisibilityGate';
import { useProfileOwnership } from './use-profile-ownership';

// A climber's full lists, pushed from their one-scroll Profile (#8682): the climbs they set
// (`/users/[userId]/climbs`) and every session (`/users/[userId]/sessions`). The old profile kept both
// in sub-tabs. Someone else's follow their profile's privacy, through the gate the profile itself uses;
// your own always open.

type ProfileListRouteProps = {
  title: string;
  children: (userId: string) => ReactNode;
};

function ProfileListRoute({ title, children }: ProfileListRouteProps) {
  const params = useLocalSearchParams<{ userId: string | string[] }>();
  const userId = typeof params.userId === 'string' ? params.userId : undefined;
  const { systemColors } = useTheme();
  const navigation = useNavigation();
  const { known, own } = useProfileOwnership(userId);

  useEffect(() => {
    // An opaque bar, like the other pushed profile screens: the list lays out below it.
    navigation.setOptions({ headerShown: true, headerTransparent: false, headerBlurEffect: undefined, title });
  }, [navigation, title]);

  const renderBody = () => {
    if (!userId || !known) {
      return (
        <View style={styles.centred}>
          <ActivityIndicator size="large" />
        </View>
      );
    }
    const list = children(userId);
    return own ? list : <ProfileVisibilityGate userId={userId}>{list}</ProfileVisibilityGate>;
  };

  return (
    <View style={[styles.fill, { backgroundColor: systemColors.background }]}>
      <ReadableColumn style={styles.fill}>{renderBody()}</ReadableColumn>
    </View>
  );
}

const renderClimbs = (userId: string) => <ProfileClimbsTab userId={userId} topInset={0} />;
const renderSessions = (userId: string) => <SessionsTab userId={userId} topInset={0} />;

/** The climbs a climber set. */
export function ProfileClimbsRoute() {
  const { t } = useTranslation('you');
  return <ProfileListRoute title={t('tabs.climbs')}>{renderClimbs}</ProfileListRoute>;
}

/** Every session a climber logged. */
export function ProfileSessionsRoute() {
  const { t } = useTranslation('you');
  return <ProfileListRoute title={t('tabs.sessions')}>{renderSessions}</ProfileListRoute>;
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  centred: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
