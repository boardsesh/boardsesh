import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../providers/theme-provider';
import { ActivityIndicator } from '../ActivityIndicator';
import { ReadableColumn } from '../ReadableColumn';
import { SheetTopBar } from '../SheetTopBar';

/** The ground that every state of this screen is on. */
export function LibraryGround({ children }: { children: ReactNode }) {
  const { top } = useSafeAreaInsets();
  const { surfaces } = useTheme();
  return (
    <View style={[styles.fill, { paddingTop: top, backgroundColor: surfaces.grouped.page }]}>
      <ReadableColumn style={styles.fill}>{children}</ReadableColumn>
    </View>
  );
}

/** Until the library is open. The way out works from the first moment. */
export function YourVideosFrame({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  return (
    <LibraryGround>
      <SheetTopBar title={t('yours.title')} leading={{ kind: 'close', onPress: onClose }} />
      <View style={styles.waiting}>
        <ActivityIndicator accessibilityLabel={common('actions.loading')} />
      </View>
    </LibraryGround>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  waiting: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
