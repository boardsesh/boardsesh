import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { spacing } from '../../theme/tokens';
import { Avatar } from '../Avatar';
import { Button } from '../Button';
import type { ButtonProps } from '../Button.types';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { storyColors } from '../story-player/story-palette';
import { COMPARE_TEXT_SCALE } from '../video-compare/compare-styles';
import { CompareText } from '../video-compare/CompareText';
import { overVideo } from './over-video';
import { UNDER_NAMES } from './page-layout';
import { SavedLine, type SavedLineProps } from './SavedLine';

export type VideoNamesProps = {
  /** How the page names them. "You" for the climber's own. */
  name: string;
  /** Whose picture. Its initials come from their own name, never from "You". */
  face: { name: string | null; avatarUrl: string | null };
  /** Null on a wall that is not theirs to see any more. */
  climbName: string | null;
  /** "V6 · 40°". It never gets shorter: the name of the climb does. */
  climbLine: string | null;
  /** Null where nothing can be done with the climb, and then its line is only words. */
  onOpenClimb: (() => void) | null;
  /** The board, and the gym it is in. */
  place: string | null;
  /** How the climber's own is doing, until it is live. It takes the place of `place`. */
  line?: string | null;
  note?: string | null;
  isWrong?: boolean;
  /** The one thing to do about that. */
  action?: Pick<ButtonProps, 'title' | 'onPress'> | null;
  /** News about the climb itself. For as long as it is there, it stands where `place` does, or under `line`. */
  saved?: SavedLineProps | null;
  /** Someone else to follow, in the same spot. */
  follow?: ReactNode;
};

/** On the video at the bottom: who is climbing, on what, and where. */
export function VideoNames({
  name,
  face,
  climbName,
  climbLine,
  onOpenClimb,
  place,
  line,
  note,
  isWrong = false,
  action,
  saved,
  follow,
}: VideoNamesProps) {
  // How their own video is doing stays next to the news. Only what never changes makes room for it.
  const more = line || !saved ? note : null;
  const where = line || saved ? null : place;
  const spokenClimb = [climbName, climbLine].filter(Boolean).join(', ');
  const climb = (
    <>
      {climbName ? (
        <CompareText
          variant="headline"
          color={storyColors.progress}
          numberOfLines={1}
          style={[overVideo.words, styles.shrinks]}
        >
          {climbName}
        </CompareText>
      ) : null}
      {climbLine ? (
        <CompareText variant="headline" color={storyColors.progress} style={[overVideo.words, styles.keeps]}>
          {climbLine}
        </CompareText>
      ) : null}
    </>
  );
  return (
    <View style={styles.names}>
      <View style={styles.climber}>
        <View style={styles.who}>
          <Avatar uri={face.avatarUrl} name={face.name} size={32} />
          <CompareText
            variant="subheadline"
            emphasized
            color={storyColors.progress}
            numberOfLines={1}
            style={[overVideo.words, styles.shrinks]}
          >
            {name}
          </CompareText>
        </View>
        {action ? (
          <Button
            {...action}
            variant="tonal"
            over="content"
            size="small"
            maxFontSizeMultiplier={COMPARE_TEXT_SCALE}
            minHeight={44}
          />
        ) : (
          follow
        )}
      </View>
      {onOpenClimb ? (
        <PressableSurface
          onPress={onOpenClimb}
          feedback="opacity"
          hitSlop={{ top: spacing[2], bottom: spacing[1] }}
          accessibilityRole="button"
          accessibilityLabel={spokenClimb}
          style={styles.climb}
        >
          {climb}
          <Icon name="chevron.right" size={12} weight="semibold" color={storyColors.progress} />
        </PressableSurface>
      ) : (
        <View style={[styles.climb, styles.onlyWords]} accessible accessibilityLabel={spokenClimb}>
          {climb}
        </View>
      )}
      {line || more || where ? (
        <View style={[styles.state, styles.onlyWords]}>
          {line ? (
            <CompareText
              variant="footnote"
              color={isWrong ? storyColors.error : storyColors.progress}
              style={overVideo.words}
            >
              {line}
            </CompareText>
          ) : null}
          {more ? (
            <CompareText variant="footnote" color={storyColors.progress} style={overVideo.words}>
              {more}
            </CompareText>
          ) : null}
          {where ? (
            <CompareText variant="footnote" color={storyColors.progress} style={[overVideo.words, styles.quiet]}>
              {where}
            </CompareText>
          ) : null}
        </View>
      ) : null}
      {saved ? <SavedLine {...saved} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // A finger between the buttons, or on plain words, is on the video.
  names: { gap: spacing[1], paddingBottom: UNDER_NAMES, pointerEvents: 'box-none' },
  climber: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: spacing[2], pointerEvents: 'box-none' },
  who: { flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: spacing[2], pointerEvents: 'none' },
  state: { gap: spacing[1] },
  onlyWords: { pointerEvents: 'none' },
  climb: { minHeight: 28, flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  shrinks: { flexShrink: 1 },
  keeps: { flexShrink: 0 },
  quiet: { opacity: 0.8 },
});
