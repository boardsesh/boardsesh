import { useEffect, useEffectEvent, type ReactNode } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useIsFocused } from 'expo-router';
import { spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { FromCloud } from '../attempts/FromCloud';
import { InlineSheetError } from '../InlineSheetError';
import { InsetGroupedActionRow } from '../InsetGroupedActionRow';
import { InsetGroupedList } from '../InsetGroupedList';
import { storyColors } from '../story-player/story-palette';
import { PostPage } from './PostPage';
import type { useOpenedSend } from './use-opened-send';

type Bar = Parameters<typeof PostPage>[0]['bar'];

type OpeningClipProps = {
  bar: Bar & { leading: NonNullable<Bar['leading']> };
  about?: Parameters<typeof PostPage>[0]['about'];
  opening: Omit<ReturnType<typeof useOpenedSend>, 'opened'>;
  /** Android's Back, where that goes another way than the bar. */
  onHardwareBack?: () => void;
  /** What else can be done about it, as rows. */
  children?: ReactNode;
};

/** While a private video comes out of the climber's photos, or when it doesn't. */
export function OpeningClip({
  bar,
  about,
  opening: { cloud, problem, tryAgain },
  onHardwareBack,
  children,
}: OpeningClipProps) {
  const { t } = useTranslation('video');
  const isFocused = useIsFocused();
  const leave = useEffectEvent(() => (onHardwareBack ?? bar.leading.onPress)());
  useEffect(() => {
    if (!isFocused) {
      return;
    }
    // Android's Back would close the whole screen, with what they said yes to on the pages before this one.
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      leave();
      return true;
    });
    return () => back.remove();
  }, [isFocused]);
  return (
    <PostPage bar={bar} about={about}>
      <View style={styles.opening}>
        {cloud ? <FromCloud {...cloud} color={storyColors.label} /> : null}
        {!cloud && !problem ? <ActivityIndicator color={storyColors.label} /> : null}
        <InlineSheetError message={problem} visible scope="post" />
      </View>
      <InsetGroupedList separatorInset="gutter">
        {problem ? <InsetGroupedActionRow label={t('sent.tryAgain')} onPress={tryAgain} /> : null}
        {children}
      </InsetGroupedList>
    </PostPage>
  );
}

const styles = StyleSheet.create({
  opening: { flexGrow: 1, minHeight: 240, alignItems: 'center', justifyContent: 'center', gap: spacing[3] },
});
