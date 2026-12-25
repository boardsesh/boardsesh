import { useCallback, useEffect } from 'react';
import { ActivityIndicator, StyleSheet, useWindowDimensions, View } from 'react-native';
// The pages are in a list of their own that knows about gestures, so on Android the cards only slide in one of these.
import { FlatList } from 'react-native-gesture-handler';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { BetaLink } from '@boardsesh/shared-schema';
import { announceQueued } from '../../lib/announce-queued';
import { spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { BETA_CARD_WIDTH, BetaVideoCardView, detectPlatform } from '../play-drawer/BetaVideoCardView';
import { storyColors } from '../story-player/story-palette';
import { COMPARE_TEXT_SCALE } from '../video-compare/compare-styles';
import { CompareText } from '../video-compare/CompareText';
import { pageLayout } from './page-layout';
import { PageTop } from './PageTop';
import type { RestOfList } from './use-video-list';

const EDGE = 16;
const WIDEST = 560;
const CARD_GAP = spacing[3];
const CARD_STEP = BETA_CARD_WIDTH + CARD_GAP;

const keyOf = ({ link }: BetaLink) => link;
const placeOf = (_links: unknown, index: number) => ({ length: CARD_STEP, offset: CARD_STEP * index, index });
const CardGap = () => <View style={styles.cardGap} />;

export type EndPageProps = {
  /** That these were all of them. Only said once that is true. */
  title: string;
  rest: RestOfList;
  onTryAgain: () => void;
  /** Null where nobody can add one. */
  add?: { onPress: () => void; isPicking: boolean; getting: string | null } | null;
  /** On Instagram and TikTok. */
  links?: readonly BetaLink[];
  onOpenLink?: (link: BetaLink) => void;
  isActive: boolean;
  /** What a screen reader has for a swipe back. */
  onPrevious: () => void;
  onClose: () => void;
};

/** After the last video: that there are no more, and what else there is. Nothing on it is empty. */
export function EndPageView({
  title,
  rest,
  onTryAgain,
  add = null,
  links = [],
  onOpenLink,
  isActive,
  onPrevious,
  onClose,
}: EndPageProps) {
  const { t } = useTranslation('video');
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { top } = pageLayout({ width, height }, insets, null);
  const side = Math.max(EDGE, (width - insets.left - insets.right - WIDEST) / 2);

  const isFailed = rest === 'failed';
  const words = isFailed ? t('pager.failed') : title;
  const isKnown = rest !== 'coming';
  useEffect(() => {
    if (isActive && isKnown) {
      announceQueued(words);
    }
  }, [isActive, isKnown, words]);

  const places = new Set(links.map(({ link }) => detectPlatform(link)?.name));
  const where = () => {
    if (places.has('instagram') && places.has('tiktok')) {
      return t('pager.both');
    }
    return places.has('tiktok') ? 'TikTok' : 'Instagram';
  };
  const renderCard = useCallback(
    ({ item }: { item: BetaLink }) => <BetaVideoCardView link={item} onPress={() => onOpenLink?.(item)} />,
    [onOpenLink],
  );
  return (
    <View style={[styles.page, { paddingLeft: insets.left, paddingRight: insets.right }]} testID="end-page">
      <PageTop top={top} onClose={onClose} />
      <View style={[styles.words, { marginHorizontal: side }]}>
        <View
          accessible
          accessibilityRole="header"
          accessibilityLabel={isKnown ? words : t('compare.loadingOne')}
          accessibilityActions={[{ name: 'previous', label: t('pager.previous') }]}
          onAccessibilityAction={onPrevious}
          style={isKnown ? null : styles.waiting}
          testID="end-title"
        >
          {isKnown ? (
            <CompareText variant="title2" color={storyColors.progress}>
              {words}
            </CompareText>
          ) : (
            <ActivityIndicator color={storyColors.label} />
          )}
        </View>
        {isFailed ? (
          <Button
            title={t('sent.tryAgain')}
            variant="tonal"
            over="content"
            onPress={onTryAgain}
            maxFontSizeMultiplier={COMPARE_TEXT_SCALE}
          />
        ) : null}
        {add ? (
          <Button
            title={t('offer.addVideo')}
            onPress={add.onPress}
            loading={add.isPicking}
            maxFontSizeMultiplier={COMPARE_TEXT_SCALE}
          />
        ) : null}
        {add?.getting ? (
          <CompareText variant="footnote" color={storyColors.label}>
            {add.getting}
          </CompareText>
        ) : null}
      </View>
      {links.length > 0 ? (
        <View style={styles.links}>
          <CompareText
            variant="headline"
            color={storyColors.progress}
            style={{ marginHorizontal: side }}
            accessibilityRole="header"
          >
            {t('pager.moreOn', { count: links.length, where: where() })}
          </CompareText>
          <FlatList
            horizontal
            data={links}
            renderItem={renderCard}
            keyExtractor={keyOf}
            getItemLayout={placeOf}
            ItemSeparatorComponent={CardGap}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: side }}
            style={styles.cards}
            initialNumToRender={4}
            maxToRenderPerBatch={4}
            windowSize={3}
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, justifyContent: 'center', gap: spacing[8], backgroundColor: '#000' },
  words: { alignItems: 'flex-start', gap: spacing[4] },
  waiting: { alignSelf: 'center' },
  links: { gap: spacing[3] },
  cards: { flexGrow: 0 },
  cardGap: { width: CARD_GAP },
});
