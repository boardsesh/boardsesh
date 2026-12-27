import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { FromCloud, type CloudProgress } from '../attempts/FromCloud';
import { Button } from '../Button';
import { Text } from '../Text';

type LibraryMessagesProps = {
  problem?: string;
  notice?: string | null;
  cloud: CloudProgress | null;
  /** Somebody's posted video is on its way, to compare with. */
  getting: { stop: () => void } | null;
  isBusy: boolean;
};

const SLOW_MS = 400;

/** Most of it is over at once, and a spinner that comes and goes would only push the list down and up. */
function useIsSlow(isBusy: boolean) {
  const [isSlow, setSlow] = useState(false);
  useEffect(() => {
    if (!isBusy) {
      setSlow(false);
      return undefined;
    }
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(timer);
  }, [isBusy]);
  return isBusy && isSlow;
}

/** On the page itself: this screen is a cover on iOS, and a toast would be behind it. */
export function LibraryMessages({ problem, notice, cloud, getting, isBusy }: LibraryMessagesProps) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { brandColors } = useTheme();
  const isSlow = useIsSlow(isBusy);
  const working = isSlow ? (
    <ActivityIndicator accessibilityLabel={common('actions.loading')} style={styles.line} />
  ) : null;
  return (
    <>
      {problem ? (
        <Text accessibilityRole="alert" variant="subheadline" color={brandColors.error} style={styles.line}>
          {problem}
        </Text>
      ) : null}
      {notice ? (
        <Text accessibilityLiveRegion="polite" variant="subheadline" style={styles.line}>
          {notice}
        </Text>
      ) : null}
      {cloud ? <FromCloud {...cloud} /> : working}
      {getting ? (
        <View style={styles.getting}>
          <Text variant="subheadline" accessibilityLiveRegion="polite" style={styles.words}>
            {t('offer.getting')}
          </Text>
          <Button title={common('actions.cancel')} variant="tonal" onPress={getting.stop} />
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  line: { paddingHorizontal: spacing[4], paddingVertical: spacing[2] },
  getting: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[2],
  },
  words: { flex: 1 },
});
