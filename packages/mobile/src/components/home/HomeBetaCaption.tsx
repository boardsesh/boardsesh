import { memo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { getGradeColor } from '@boardsesh/board-constants/grade-colors';
import { useGradeFormat } from '../../hooks/use-grade-format';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { useVideoCommentCount } from '../../lib/climb-videos/use-video-comment-count';
import { useVideoLike } from '../../lib/climb-videos/use-video-like';
import type { RecentBetaVideo } from '../../lib/graphql/hooks';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { PressableSurface } from '../PressableSurface';
import { ProfileGradePill } from '../profile/ProfileGradePill';
import { Text } from '../Text';

const LINE_GAP = 2;
const TITLE_HEIGHT = 20;
const LINE_HEIGHT = 16;
/** Room for all three lines, so the shelf is as high for a video nobody has liked yet. */
export const HOME_BETA_CAPTION_HEIGHT = TITLE_HEIGHT + 2 * (LINE_HEIGHT + LINE_GAP);
/** The words stay in step with a card that is 130 wide. */
const MAX_FONT_SCALE = 1.5;

type CaptionProps = {
  climbName: string | null | undefined;
  grade?: { label: string; color: string | undefined } | null;
  climber: string | null;
  angle: number | null;
  /** "12 likes · 3 replies". Null when there is neither. */
  social?: string | null;
  onOpen: (() => void) | null;
};

/** The words under a card. A tap on them opens the climb. */
function Caption({ climbName, grade, climber, angle, social, onOpen }: CaptionProps) {
  const { t } = useTranslation('feed');
  const { t: tVideo } = useTranslation('video');
  const { systemColors } = useTheme();
  const climb = climbName ?? t('mobile.home.sections.beta.unknownClimb');
  const angleWords = angle === null ? null : tVideo('compare.angle', { angle });
  const label = [t('mobile.home.sections.beta.openClimb', { climb }), grade?.label, climber, angleWords, social];
  return (
    <PressableSurface
      onPress={onOpen ?? undefined}
      disabled={onOpen === null}
      feedback="opacity"
      accessibilityRole="button"
      accessibilityLabel={label.filter(Boolean).join(', ')}
      style={styles.caption}
    >
      <View style={styles.titleLine}>
        <Text
          variant="caption1"
          emphasized
          color={systemColors.label}
          numberOfLines={1}
          maxFontSizeMultiplier={MAX_FONT_SCALE}
          style={styles.shrink}
        >
          {climb}
        </Text>
        {grade ? <ProfileGradePill grade={grade.label} color={grade.color} /> : null}
      </View>
      {climber || angleWords ? (
        <View style={styles.line}>
          {climber ? (
            <Line style={styles.shrink} isOneLine>
              {climber}
            </Line>
          ) : null}
          {/* Apart from the name, so that a long name never cuts the angle. */}
          {angleWords ? <Line isOneLine>{climber ? ` · ${angleWords}` : angleWords}</Line> : null}
        </View>
      ) : null}
      {social ? <Line>{social}</Line> : null}
    </PressableSurface>
  );
}

function Line({ children, style, isOneLine }: { children: ReactNode; style?: object; isOneLine?: boolean }) {
  return (
    <Text
      variant="caption1"
      tone="secondary"
      numberOfLines={isOneLine ? 1 : 2}
      maxFontSizeMultiplier={MAX_FONT_SCALE}
      style={style}
    >
      {children}
    </Text>
  );
}

export const PostedCaption = memo(function PostedCaption({
  video,
  onOpen,
}: {
  video: ShownVideo;
  onOpen: (() => void) | null;
}) {
  const { t } = useTranslation('feed');
  const { t: tVideo } = useTranslation('video');
  const { formatGrade } = useGradeFormat();
  const { count: likes } = useVideoLike(video);
  const replies = useVideoCommentCount(video);
  const { name, difficulty, boardName, angle } = video.climb;
  const gradeLabel = formatGrade(difficulty, boardName);
  const social = [
    likes > 0 ? t('mobile.home.sections.beta.likes', { count: likes }) : null,
    replies > 0 ? t('mobile.home.sections.beta.replies', { count: replies }) : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <Caption
      climbName={name}
      grade={gradeLabel ? { label: gradeLabel, color: getGradeColor(difficulty) } : null}
      climber={video.isMine ? tVideo('compare.you') : video.climber?.displayName?.trim() || tVideo('compare.climber')}
      angle={angle}
      social={social || null}
      onOpen={onOpen}
    />
  );
});

/** A video on Instagram or TikTok: it has no likes or replies, and its climb's grade is asked for apart. */
export const LinkedCaption = memo(function LinkedCaption({
  video,
  difficulty,
  onOpen,
}: {
  video: RecentBetaVideo;
  /** The climb's grade as the server names it. Null while it isn't known, or when it has none. */
  difficulty: string | null;
  onOpen: (() => void) | null;
}) {
  const { formatGrade } = useGradeFormat();
  const gradeLabel = formatGrade(difficulty, video.boardType);
  const username = video.betaLink.foreign_username?.trim();
  return (
    <Caption
      climbName={video.climbName}
      grade={gradeLabel ? { label: gradeLabel, color: getGradeColor(difficulty) } : null}
      climber={username ? `@${username}` : null}
      angle={video.betaLink.angle}
      onOpen={onOpen}
    />
  );
});

const styles = StyleSheet.create({
  caption: {
    minHeight: HOME_BETA_CAPTION_HEIGHT,
    gap: LINE_GAP,
  },
  titleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: TITLE_HEIGHT,
    gap: spacing[1],
  },
  line: {
    flexDirection: 'row',
  },
  shrink: {
    flexShrink: 1,
  },
});
