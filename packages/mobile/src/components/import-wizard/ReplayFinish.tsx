import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { spacing } from '../../theme/tokens';
import { TextAction } from '../TextAction';

/** Back to the finish, from anywhere in the video. It stays while the finish plays, so nothing under it moves. */
export function ReplayFinish({ onPress }: { onPress: () => void }) {
  const { t } = useTranslation('video');
  return (
    <View style={styles.row}>
      <TextAction label={t('check.replayFinish')} onPress={onPress} reach="down" testID="check-replay-finish" />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'flex-end', paddingTop: spacing[2] },
});
