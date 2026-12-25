import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { spacing } from '../../theme/tokens';
import { BottomActionBar } from '../BottomActionBar';
import type { LineUp } from './use-line-up';

type LineUpActionsProps = Pick<LineUp, 'number' | 'changed' | 'clashes' | 'save' | 'remove'>;

/** Lines up what is on screen, and says beforehand what that does. */
export function LineUpActions({ number, changed, clashes, save, remove }: LineUpActionsProps) {
  const { t } = useTranslation('video');
  const title = () => {
    if (clashes.length > 1) {
      return t('lineUp.replaceMany', { count: clashes.length });
    }
    if (clashes.length === 1) {
      return t('lineUp.replace', { number: clashes[0] });
    }
    if (number === null) {
      return t('lineUp.here');
    }
    return changed ? t('lineUp.changeMove', { number }) : t('lineUp.linedUp');
  };
  return (
    <View style={styles.actions}>
      <BottomActionBar
        // Remove keeps its place when there is nothing to remove. Coming and going, it would
        // slide under a thumb that taps the main button twice.
        actions={[
          { title: t('lineUp.remove'), onPress: remove, disabled: number === null },
          { title: title(), onPress: save, disabled: number !== null && !changed },
        ]}
        emphasis="last"
        layout="row"
        // The page around it already keeps clear of the edges.
        placement="sheet"
      />
    </View>
  );
}

const styles = StyleSheet.create({ actions: { paddingHorizontal: spacing[4], paddingTop: spacing[1] } });
