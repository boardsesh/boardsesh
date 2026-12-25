import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useCappedTextProps } from '../../hooks/use-capped-text-props';
import { useClimbLaterLossWords } from '../../hooks/use-climb-later-loss-words';
import { useTheme } from '../../providers/theme-provider';
import { materialSurfaces } from '../../theme/colors';
import { CHROME_LABEL_MAX_FONT_SCALE } from '../../theme/typography';
import { LargeContentViewer } from '../LargeContentViewer';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import type { ClimbLaterNews } from './climb-later-news';

type ClimbLaterLineProps = {
  news: ClimbLaterNews;
  /** The track's line is above it, so this one has a single line. */
  hasLineAbove: boolean;
  onSeeList: () => void;
};

/**
 * What a Climb later tap in the player came to: "Saved to Climb later · See
 * list". Where it leads to the list, the whole frame is the button: the words are
 * 11 pt tall and the frame is 44. The words are cut before See list is.
 */
export function ClimbLaterLine({ news, hasLineAbove, onSeeList }: ClimbLaterLineProps) {
  const { t } = useTranslation('common');
  const wordsForLoss = useClimbLaterLossWords();
  const { brandColors, colorScheme } = useTheme();
  const lineText = useCappedTextProps('caption2', CHROME_LABEL_MAX_FONT_SCALE);
  const resolveWords = (): string => {
    switch (news) {
      case 'saved':
        return t('climbLater.savedTo');
      case 'removed':
        return t('climbLater.removedFrom');
      default:
        return wordsForLoss(news);
    }
  };
  const words = resolveWords();
  // Taking some climbs off a full list is done on the list.
  const seeList = news === 'saved' || news === 'full' ? t('climbLater.seeList') : null;
  const spoken = seeList ? `${words}. ${seeList}` : words;
  const reach = (
    <LargeContentViewer title={spoken} onActivate={seeList ? onSeeList : undefined} style={StyleSheet.absoluteFill}>
      <View style={StyleSheet.absoluteFill} />
    </LargeContentViewer>
  );
  return (
    <>
      <View
        style={styles.row}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        testID="player-climb-later-line"
      >
        <Text
          variant="caption2"
          color={materialSurfaces[colorScheme].secondaryLabel}
          numberOfLines={hasLineAbove ? 1 : 2}
          adjustsFontSizeToFit={!hasLineAbove}
          minimumFontScale={0.85}
          {...lineText}
          style={[lineText.style, styles.words]}
        >
          {words}
        </Text>
        {seeList ? (
          <Text
            variant="caption2"
            emphasized
            color={brandColors.primaryStrong}
            numberOfLines={1}
            {...lineText}
            style={[lineText.style, styles.seeList]}
          >
            {` · ${seeList}`}
          </Text>
        ) : null}
      </View>
      {seeList ? (
        <PressableSurface
          testID="player-climb-later-see-list"
          onPress={onSeeList}
          feedback="opacity"
          accessibilityRole="button"
          accessibilityLabel={spoken}
          style={StyleSheet.absoluteFill}
        >
          {reach}
        </PressableSurface>
      ) : (
        <View accessible accessibilityRole="text" accessibilityLabel={spoken} style={StyleSheet.absoluteFill}>
          {reach}
        </View>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  words: {
    flexShrink: 1,
    minWidth: 0,
    textAlign: 'center',
  },
  seeList: {
    flexShrink: 0,
  },
});
