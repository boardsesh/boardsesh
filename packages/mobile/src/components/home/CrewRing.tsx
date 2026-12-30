import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius } from '../../theme/tokens';
import { CHROME_LABEL_MAX_FONT_SCALE } from '../../theme/typography';
import { Avatar } from '../Avatar';
import { Icon } from '../Icon';
import { shortPersonName } from '../live-sessions/live-session-model';
import { useLiveSessionColors } from '../live-sessions/use-live-session-colors';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';

export const CREW_RING_SIZE = 68;
/** How far the Live label and the play badge hang under the ring. */
export const CREW_RING_BADGE_DROP = 6;
export const CREW_RING_NAME_GAP = 10;
const RING_WIDTH = 2;
const RING_GAP = 2;
const AVATAR_SIZE = CREW_RING_SIZE - 2 * (RING_WIDTH + RING_GAP);
const PLAY_BADGE_SIZE = 20;
/** "En directo" is wider than the ring. Less than half the room between two rings, so two of them never touch. */
const BADGE_OVERHANG = 5;
const LIVE_PADDING = 6;

/** `live` is on a wall now, `new` has videos to watch, `seen` has none left. */
export type CrewRingState = 'live' | 'new' | 'seen';

type CrewRingProps = {
  userId: string;
  name: string | null;
  avatarUrl: string | null;
  state: CrewRingState;
  /** How many videos are new. Only read for `new`. */
  newCount: number;
  /** The live session is one that the viewer is in too, so there is nothing to join. */
  isOwnSession: boolean;
  width: number;
  onPress: (userId: string) => void;
};

/**
 * One climber of the crew. The colour of the ring never says anything alone: amber comes with "Live" under it, violet
 * with a play badge, and grey with neither and a quieter name.
 */
export const CrewRing = memo(function CrewRing({
  userId,
  name,
  avatarUrl,
  state,
  newCount,
  isOwnSession,
  width,
  onPress,
}: CrewRingProps) {
  const { t } = useTranslation('feed');
  const { systemColors } = useTheme();
  const colors = useLiveSessionColors();
  const fullName = name?.trim() || t('mobile.liveSessions.names.someone');

  const ringColor = { live: colors.live, new: colors.primary, seen: systemColors.separator }[state];
  const spoken = () => {
    if (state === 'live') {
      return isOwnSession
        ? t('mobile.home.rings.liveOwn', { name: fullName })
        : t('mobile.home.rings.live', { name: fullName });
    }
    return state === 'new'
      ? t('mobile.home.rings.newVideos', { name: fullName, count: newCount })
      : t('mobile.home.rings.seen', { name: fullName });
  };

  return (
    <PressableSurface
      testID={`crew-ring-${state}`}
      accessibilityRole="button"
      accessibilityLabel={spoken()}
      onPress={() => onPress(userId)}
      style={[styles.cell, { width }]}
    >
      <View style={[styles.ring, { borderColor: ringColor }]}>
        <Avatar uri={avatarUrl} name={fullName} size={AVATAR_SIZE} fallback="monogram" />
      </View>
      <View style={styles.badgeRow} pointerEvents="none">
        {state === 'live' ? (
          <View style={[styles.live, { backgroundColor: colors.live, borderColor: systemColors.background }]}>
            <Text
              variant="caption2"
              color={colors.liveInk}
              numberOfLines={1}
              maxFontSizeMultiplier={CHROME_LABEL_MAX_FONT_SCALE}
              style={styles.bold}
            >
              {t('mobile.liveSessions.live')}
            </Text>
          </View>
        ) : null}
        {state === 'new' ? (
          <View style={[styles.play, { backgroundColor: colors.primaryFill, borderColor: systemColors.background }]}>
            <Icon name="play.fill" size={9} color={colors.onPrimary} />
          </View>
        ) : null}
      </View>
      <Text
        variant="caption1"
        tone={state === 'seen' ? 'secondary' : 'primary'}
        numberOfLines={1}
        style={[styles.name, { width }]}
      >
        {shortPersonName(name) ?? fullName}
      </Text>
    </PressableSurface>
  );
});

const styles = StyleSheet.create({
  cell: { alignItems: 'center' },
  ring: {
    width: CREW_RING_SIZE,
    height: CREW_RING_SIZE,
    borderRadius: borderRadius.full,
    borderWidth: RING_WIDTH,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeRow: {
    position: 'absolute',
    top: 0,
    left: -BADGE_OVERHANG,
    right: -BADGE_OVERHANG,
    height: CREW_RING_SIZE + CREW_RING_BADGE_DROP,
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  live: {
    paddingHorizontal: LIVE_PADDING,
    borderRadius: borderRadius.full,
    borderWidth: 2,
  },
  play: {
    width: PLAY_BADGE_SIZE,
    height: PLAY_BADGE_SIZE,
    borderRadius: borderRadius.full,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bold: { fontWeight: '700' },
  name: { marginTop: CREW_RING_NAME_GAP, textAlign: 'center' },
});
