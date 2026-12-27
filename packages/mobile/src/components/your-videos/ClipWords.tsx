import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { storyColors } from '../story-player/story-palette';
import { CompareText } from '../video-compare/CompareText';
import { overVideo } from '../video-player/over-video';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { climbLine } from '../video-compare/climb-line';
import type { VideoClimb } from './your-video';

type ClipWordsProps = {
  climb: VideoClimb | null;
  /** How it went and when, or what the climb and the guess come from. */
  line: string;
  /** Who can watch it, when that needs saying. */
  note?: string | null;
  /** To the climb, or to pick another while sorting. */
  onClimb: () => void;
};

/** What a climber's own video says about itself, bottom left on it. No name and no face: it is theirs. */
export function ClipWords({ climb, line, note = null, onClimb }: ClipWordsProps) {
  const { t } = useTranslation('video');
  const { formatGrade } = useGradeFormat();
  // White, unlike in a list: a red grade can't be read on every wall.
  const grade = climb && formatGrade(climb.difficulty, climb.boardName);
  const name = climb?.name ?? t('share.title');
  const spoken = climb ? [name, climbLine(climb, formatGrade, t)].filter(Boolean).join(', ') : name;
  return (
    <View style={styles.words}>
      <PressableSurface
        onPress={onClimb}
        feedback="opacity"
        accessibilityRole="button"
        accessibilityLabel={spoken}
        style={styles.climb}
      >
        <CompareText
          variant="headline"
          color={storyColors.label}
          numberOfLines={2}
          style={[styles.name, overVideo.words]}
        >
          {name}
        </CompareText>
        {grade ? (
          <CompareText variant="headline" color={storyColors.label} style={[styles.grade, overVideo.words]}>
            {grade}
          </CompareText>
        ) : null}
        <Icon name="chevron.right" size={14} weight="semibold" color={storyColors.label} />
      </PressableSurface>
      <CompareText variant="subheadline" numeric color={storyColors.label} style={overVideo.words}>
        {line}
      </CompareText>
      {note ? (
        <CompareText variant="footnote" color={storyColors.label} style={overVideo.words}>
          {note}
        </CompareText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  words: { gap: 2, paddingBottom: spacing[2] },
  climb: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  name: { flexShrink: 1 },
  grade: { flexShrink: 0 },
});
