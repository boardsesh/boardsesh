import type { SessionDetailTick, SessionFeedParticipant } from '@boardsesh/shared-schema';
import { memo, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { FlatList, StyleSheet, View, type ListRenderItemInfo } from 'react-native';
import type { BetaLink } from '../../../lib/beta-video-url';
import type { SessionBetaItem, SessionLinkItem } from '../../../lib/climb-videos/session-page-videos';
import type { ShownVideo } from '../../../lib/climb-videos/shown-video';
import { spacing } from '../../../theme/tokens';
import { ShelfSection } from '../../ShelfHeader';
import { TextAction } from '../../TextAction';
import { LinkCaption, VideoCaption } from './SessionBetaCaption';
import { SessionLinkStill, SessionVideoStill } from './SessionStill';

const CARD_WIDTH = 204;
const STILL_HEIGHT = 362;
const CARD_GAP = spacing[3];
const CARD_STEP = CARD_WIDTH + CARD_GAP;
const LIST_INSET = spacing[4];

const keyExtractor = ({ key }: SessionBetaItem) => key;
const getItemLayout = (_items: ArrayLike<SessionBetaItem> | null | undefined, index: number) => ({
  length: CARD_STEP,
  offset: LIST_INSET + CARD_STEP * index,
  index,
});

function CardGap() {
  return <View style={styles.gap} />;
}

export type SessionBetaActions = {
  onOpenVideo: (video: ShownVideo) => void;
  onOpenLink: (link: BetaLink) => void;
  onOpenClimb: (tick: SessionDetailTick) => void;
  /** A still did not load. */
  onPosterError: () => void;
};

type SessionBetaShelfProps = SessionBetaActions & {
  items: readonly SessionBetaItem[];
  participantById: ReadonlyMap<string, SessionFeedParticipant>;
  isMultiUser: boolean;
  /** Null without a video for our own player. */
  onPlayAll: (() => void) | null;
};

/** Every video of a session, large: a tap on one plays it, a tap on the words under it opens the climb. */
export const SessionBetaShelf = memo(function SessionBetaShelf({
  items,
  participantById,
  isMultiUser,
  onPlayAll,
  onOpenVideo,
  onOpenLink,
  onOpenClimb,
  onPosterError,
}: SessionBetaShelfProps) {
  const { t } = useTranslation('session');
  const renderItem = useCallback(
    ({ item }: ListRenderItemInfo<SessionBetaItem>) =>
      item.kind === 'video' ? (
        <View style={styles.card}>
          <SessionVideoStill item={item} onOpen={onOpenVideo} onPosterError={onPosterError} style={styles.cardStill} />
          <VideoCaption video={item.video} tick={item.tick} onOpenClimb={onOpenClimb} />
        </View>
      ) : (
        <LinkCard
          item={item}
          climber={isMultiUser ? (participantById.get(item.tick.userId) ?? null) : null}
          onOpenLink={onOpenLink}
          onOpenClimb={onOpenClimb}
        />
      ),
    [participantById, isMultiUser, onOpenVideo, onOpenLink, onOpenClimb, onPosterError],
  );
  return (
    <ShelfSection
      title={t('mobile.sessionPage.beta')}
      trailing={
        onPlayAll ? (
          <TextAction
            icon="play.fill"
            label={t('mobile.sessionPage.playAll')}
            accessibilityLabel={t('mobile.sessionPage.playAllLabel')}
            onPress={onPlayAll}
            reach="up"
          />
        ) : null
      }
    >
      {/* FlatList, not FlashList: cards of one size that snap on getItemLayout. */}
      <FlatList
        horizontal
        data={items}
        renderItem={renderItem}
        keyExtractor={keyExtractor}
        getItemLayout={getItemLayout}
        ItemSeparatorComponent={CardGap}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.shelf}
        snapToInterval={CARD_STEP}
        snapToAlignment="start"
        decelerationRate="fast"
        initialNumToRender={3}
        maxToRenderPerBatch={3}
        windowSize={3}
      />
    </ShelfSection>
  );
});

const LinkCard = memo(function LinkCard({
  item: { link, tick },
  climber,
  onOpenLink,
  onOpenClimb,
}: Pick<SessionBetaActions, 'onOpenLink' | 'onOpenClimb'> & {
  item: SessionLinkItem;
  /** Who of the crew added it. Null in a session of one, where that says nothing. */
  climber: SessionFeedParticipant | null;
}) {
  const { t } = useTranslation('session');
  const addedBy = climber?.displayName?.trim();
  const username = link.foreign_username?.trim();
  const say = () => {
    if (addedBy) {
      return t('mobile.betaVideos.cardLabelByUploader', { name: addedBy });
    }
    return username ? t('mobile.betaVideos.cardLabelWithUser', { username }) : t('mobile.betaVideos.cardLabel');
  };
  return (
    <View style={styles.card}>
      <SessionLinkStill
        link={link}
        label={[say(), tick.climbName].filter(Boolean).join(', ')}
        onOpen={onOpenLink}
        style={styles.cardStill}
      />
      <LinkCaption
        tick={tick}
        onOpenClimb={onOpenClimb}
        who={addedBy || (username ? `@${username}` : null)}
        avatarUrl={climber?.avatarUrl ?? null}
        hasFace={!!addedBy}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  shelf: { paddingHorizontal: LIST_INSET },
  gap: { width: CARD_GAP },
  card: { width: CARD_WIDTH },
  cardStill: { width: CARD_WIDTH, height: STILL_HEIGHT },
});
