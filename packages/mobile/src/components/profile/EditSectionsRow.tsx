import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { TextAction } from '../TextAction';
import { useProfileFormat } from './use-profile-format';

export type EditSectionsRowProps = { onPress: () => void };

/** The quiet "Edit sections" action at the foot of the own profile. */
export const EditSectionsRow = memo(function EditSectionsRow({ onPress }: EditSectionsRowProps) {
  const { t } = useProfileFormat();
  return (
    <View style={styles.row}>
      <TextAction label={t('mobile.profileSummary.edit.sections')} onPress={onPress} />
    </View>
  );
});

const styles = StyleSheet.create({
  row: { alignItems: 'center' },
});
