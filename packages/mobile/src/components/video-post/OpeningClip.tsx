import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { FromCloud } from '../attempts/FromCloud';
import { InlineSheetError } from '../InlineSheetError';
import { InsetGroupedActionRow } from '../InsetGroupedActionRow';
import { InsetGroupedList } from '../InsetGroupedList';
import { storyColors } from '../story-player/story-palette';
import { PostPage } from './PostPage';
import type { useOpenedSend } from './use-opened-send';

type OpeningClipProps = {
  bar: Parameters<typeof PostPage>[0]['bar'];
  opening: Omit<ReturnType<typeof useOpenedSend>, 'opened'>;
  /** What else can be done about it, as rows. */
  children?: ReactNode;
};

/** While a private video comes out of the climber's photos, or when it doesn't. */
export function OpeningClip({ bar, opening: { cloud, problem, tryAgain }, children }: OpeningClipProps) {
  const { t } = useTranslation('video');
  return (
    <PostPage bar={bar}>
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
