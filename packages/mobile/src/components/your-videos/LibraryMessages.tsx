import { useEffect, useState } from 'react';
import { StyleSheet, View, type ColorValue } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { useFetchingWords, type CloudProgress } from '../attempts/FromCloud';
import { InsetGroupedCell } from '../InsetGroupedCell';
import { Text } from '../Text';
import { TextAction } from '../TextAction';

/** An import that goes on by itself: a line for how far it is or what it asks, with what can be done about it. */
export type ImportStatusLine = { text: string; actions: readonly { label: string; onPress: () => void }[] };

type LibraryMessagesProps = {
  problem?: string;
  notice?: string | null;
  cloud: CloudProgress | null;
  /** Somebody's posted video is on its way, to compare with. */
  getting: { stop: () => void } | null;
  isBusy: boolean;
  adding?: readonly ImportStatusLine[];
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

type LineProps = { children: string; color?: ColorValue; role?: 'alert'; isLive?: boolean; onCancel?: () => void };

/** What there is to say, and at the end of it the one thing to do about it. */
function Line({ children, color, role, isLive = false, onCancel }: LineProps) {
  const { t: common } = useTranslation('common');
  return (
    <View style={styles.line}>
      <Text
        variant="subheadline"
        numeric
        color={color}
        accessibilityRole={role}
        accessibilityLiveRegion={isLive ? 'polite' : undefined}
        style={styles.words}
      >
        {children}
      </Text>
      {onCancel ? <TextAction label={common('actions.cancel')} onPress={onCancel} /> : null}
    </View>
  );
}

function CloudLine({ fraction, stop }: CloudProgress) {
  return <Line onCancel={stop}>{useFetchingWords(fraction)}</Line>;
}

/** On the page itself: this screen is a cover on iOS, and a toast would be behind it. */
export function LibraryMessages({ problem, notice, cloud, getting, isBusy, adding = [] }: LibraryMessagesProps) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { brandColors } = useTheme();
  const isSlow = useIsSlow(isBusy) && !cloud && !getting;
  if (!problem && !notice && !cloud && !getting && !isSlow && !adding.length) {
    return null;
  }
  return (
    <View style={styles.around}>
      <InsetGroupedCell position="only">
        <View style={styles.lines}>
          {problem ? (
            <Line role="alert" color={brandColors.error}>
              {problem}
            </Line>
          ) : null}
          {notice ? <Line isLive>{notice}</Line> : null}
          {adding.map(({ text, actions }) => (
            <View key={text} style={styles.asking}>
              <Line isLive>{text}</Line>
              <View style={styles.answers}>
                {actions.map(({ label, onPress }) => (
                  <TextAction key={label} label={label} onPress={onPress} />
                ))}
              </View>
            </View>
          ))}
          {cloud ? <CloudLine {...cloud} /> : null}
          {getting ? (
            <Line isLive onCancel={getting.stop}>
              {t('offer.getting')}
            </Line>
          ) : null}
          {isSlow ? <ActivityIndicator accessibilityLabel={common('actions.loading')} style={styles.working} /> : null}
        </View>
      </InsetGroupedCell>
    </View>
  );
}

const styles = StyleSheet.create({
  around: { paddingTop: spacing[3] },
  lines: { padding: spacing[4], gap: spacing[3] },
  line: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  words: { flex: 1 },
  working: { alignSelf: 'flex-start' },
  asking: { gap: spacing[2] },
  answers: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', columnGap: spacing[4] },
});
