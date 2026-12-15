import { memo, useCallback } from 'react';
import { StyleSheet, View } from 'react-native';
import { useUserClimbs } from '../../lib/graphql/hooks/use-social';
import { scopedRouter as router } from '../../lib/routing/scoped-navigation';
import { SHELF_SECTION_GAP } from '../ShelfHeader';
import { TextAction } from '../TextAction';
import { useProfileFormat } from './use-profile-format';

/**
 * "12 climbs created" at the foot of someone else's one-scroll Profile (#8682): the way to the climbs
 * they set, which the old profile kept in a Climbs sub-tab. Like the profile's shelves it loads its own
 * data and draws nothing for a climber who set none, or while the first page loads. The screen it opens
 * reads the same query, so the list is there when it arrives.
 */
export const ProfileCreatedClimbsRow = memo(function ProfileCreatedClimbsRow({ userId }: { userId: string }) {
  const { t } = useProfileFormat();
  const { data } = useUserClimbs(userId);
  const count = data?.pages[0]?.totalCount ?? 0;
  const open = useCallback(() => {
    router.push({ pathname: '/users/[userId]/climbs', params: { userId } });
  }, [userId]);
  if (count === 0) {
    return null;
  }
  return (
    <View style={styles.row}>
      <TextAction
        label={t('mobile.profileSummary.createdClimbs', { count })}
        onPress={open}
        chevron
        testID="profile-created-climbs"
      />
    </View>
  );
});

const styles = StyleSheet.create({
  row: { alignItems: 'center', marginTop: SHELF_SECTION_GAP },
});
