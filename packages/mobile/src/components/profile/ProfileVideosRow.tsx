import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useArchive } from '../../lib/attempts/use-archive';
import { openAllVideos } from '../attempts/open-attempts';
import { TextAction } from '../TextAction';

/** The way to every video they saved, at the foot of their own Profile. Only where there is a library to open. */
export const ProfileVideosRow = memo(function ProfileVideosRow() {
  const { t } = useTranslation('video');
  const archive = useArchive();
  return archive ? (
    <View style={styles.row}>
      <TextAction
        label={t('yours.title')}
        onPress={() => archive.current() && openAllVideos(archive.owner)}
        chevron
        testID="profile-your-videos"
      />
    </View>
  ) : null;
});

const styles = StyleSheet.create({ row: { alignItems: 'center' } });
