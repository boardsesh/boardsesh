import { getGradeColor } from '@boardsesh/board-constants/grade-colors';
import type { SessionDetailTick } from '@boardsesh/shared-schema';
import { memo, useCallback, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { useGradeFormat } from '../../../hooks/use-grade-format';
import type { ShownVideo } from '../../../lib/climb-videos/shown-video';
import { useVideoLike } from '../../../lib/climb-videos/use-video-like';
import { useTheme } from '../../../providers/theme-provider';
import { spacing } from '../../../theme/tokens';
import { Avatar } from '../../Avatar';
import { Icon } from '../../Icon';
import { PressableSurface } from '../../PressableSurface';
import { ProfileGradePill } from '../../profile/ProfileGradePill';
import { Text } from '../../Text';

/** The words stay in step with a card that doesn't grow. */
const MAX_FONT_SCALE = 1.5;

type CaptionProps = {
  climbName: string | null | undefined;
  difficulty: string | null | undefined;
  boardName: string;
  /** Whose it is, for a screen reader. */
  who: string | null;
  /** What else is on the second line, in words. */
  more?: string | null;
  /** The log of the climb. Without one there is nothing to open. */
  tick: SessionDetailTick | null;
  onOpenClimb: (tick: SessionDetailTick) => void;
  children: ReactNode;
};

/** The words under a card: the climb and its grade, then whose video it is. A tap on them opens the climb. */
function Caption({ climbName, difficulty, boardName, who, more, tick, onOpenClimb, children }: CaptionProps) {
  const { t } = useTranslation('feed');
  const { formatGrade } = useGradeFormat();
  const climb = climbName ?? t('mobile.home.sections.beta.unknownClimb');
  const grade = formatGrade(difficulty, boardName);
  const open = useCallback(() => {
    if (tick) {
      onOpenClimb(tick);
    }
  }, [tick, onOpenClimb]);
  return (
    <PressableSurface
      onPress={open}
      disabled={tick === null}
      feedback="opacity"
      accessibilityRole={tick ? 'button' : 'text'}
      accessibilityLabel={[tick ? t('mobile.home.sections.beta.openClimb', { climb }) : climb, grade, who, more]
        .filter(Boolean)
        .join(', ')}
      style={styles.caption}
    >
      <View style={styles.line}>
        <Text
          variant="subheadline"
          emphasized
          numberOfLines={1}
          maxFontSizeMultiplier={MAX_FONT_SCALE}
          style={styles.name}
        >
          {climb}
        </Text>
        {/* The name gives way, never the grade. */}
        {grade ? <ProfileGradePill grade={grade} color={getGradeColor(difficulty)} /> : null}
      </View>
      <View style={styles.whoLine}>{children}</View>
    </PressableSurface>
  );
}

function Who({ children }: { children: string }) {
  return (
    <Text
      variant="footnote"
      tone="secondary"
      numberOfLines={1}
      maxFontSizeMultiplier={MAX_FONT_SCALE}
      style={styles.name}
    >
      {children}
    </Text>
  );
}

type PlaceProps = Pick<CaptionProps, 'tick' | 'onOpenClimb'>;

export const VideoCaption = memo(function VideoCaption({ video, ...place }: PlaceProps & { video: ShownVideo }) {
  const { t } = useTranslation('feed');
  const { t: tVideo } = useTranslation('video');
  const { systemColors } = useTheme();
  const { count: likes } = useVideoLike(video);
  const { climb, climber, isMine } = video;
  const name = climber?.displayName?.trim();
  const who = isMine ? tVideo('compare.you') : name || tVideo('compare.climber');
  return (
    <Caption
      climbName={climb.name}
      difficulty={climb.difficulty}
      boardName={climb.boardName}
      who={who}
      more={likes > 0 ? t('mobile.home.sections.beta.likes', { count: likes }) : null}
      {...place}
    >
      <Avatar name={name} uri={climber?.avatarUrl} size={18} />
      <Who>{who}</Who>
      {likes > 0 ? (
        <View style={styles.likes}>
          <Icon name="favorite" size={12} color={systemColors.secondaryLabel} />
          <Text variant="footnote" tone="secondary" numeric maxFontSizeMultiplier={MAX_FONT_SCALE}>
            {likes}
          </Text>
        </View>
      ) : null}
    </Caption>
  );
});

/** A video on Instagram or TikTok says who of the session added it, or else whose account it is on. */
export const LinkCaption = memo(function LinkCaption({
  tick,
  onOpenClimb,
  who,
  avatarUrl,
  hasFace,
}: {
  tick: SessionDetailTick;
  onOpenClimb: CaptionProps['onOpenClimb'];
  who: string | null;
  avatarUrl: string | null;
  hasFace: boolean;
}) {
  return (
    <Caption
      climbName={tick.climbName}
      difficulty={tick.difficultyName}
      boardName={tick.boardType}
      who={who}
      tick={tick}
      onOpenClimb={onOpenClimb}
    >
      {hasFace ? <Avatar name={who} uri={avatarUrl} size={18} /> : null}
      {who ? <Who>{who}</Who> : null}
    </Caption>
  );
});

const styles = StyleSheet.create({
  caption: { paddingTop: spacing[2], minHeight: 44 },
  line: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  whoLine: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 3, minHeight: 18 },
  name: { flex: 1 },
  likes: { flexDirection: 'row', alignItems: 'center', gap: 3 },
});
