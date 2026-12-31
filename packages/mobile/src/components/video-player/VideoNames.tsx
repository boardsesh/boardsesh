import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { spokenSize } from '../../lib/climb-videos/video-place';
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

const GAP = spacing[1];
/** Air above and below the line of the climb. */
const CLIMB_AIR = 3;
/**
 * The lines stand closer together than two fingers, so where the place is a button it takes a finger up to the
 * words of the climb, and the climb from there up. Below it, it takes what the names have under them
 * (`UNDER_NAMES`), and as much of a note. All of it is inside the names, or Android would not hear it.
 */
const UP_TO_CLIMB = GAP + CLIMB_AIR;

export type VideoNamesProps = {
  /** How the page names them. "You" for the climber's own. */
  name: string;
  /** Whose picture. Its initials come from their own name, never from "You". */
  face: { name: string | null; avatarUrl: string | null };
  /** Null on a wall that is not theirs to see any more. */
  climbName: string | null;
  /** "V6 · 40°". It never gets shorter: the name of the climb does. */
  climbLine: string | null;
  /** Who can watch it, for its own climber, when that is not everyone. */
  audience?: string | null;
  /** Null where nothing can be done with the climb, and then its line is only words. */
  onOpenClimb: (() => void) | null;
  /** The board and its gym, or only the type of board. */
  place: string | null;
  /** The gym that a tap on `place` opens. Without one the place is only words. */
  gym?: { name: string; onOpen: () => void } | null;
  /** How the climber's own is doing, until it is live. It takes the place of `place`. */
  line?: string | null;
  /** More about that line, or about who sees `place`. */
  note?: string | null;
  isWrong?: boolean;
  /** The one thing to do about that. */
  action?: Pick<ButtonProps, 'title' | 'onPress'> | null;
  /** The answers to a question that is in `line`, right under it. The one that gets it posted comes last. */
  answers?: readonly Pick<ButtonProps, 'title' | 'onPress'>[];
  /** Someone else to follow, in the same spot. */
  follow?: ReactNode;
  /** News about the climb. It is on top because the names stand on the bottom: nothing moves when it comes or goes. */
  saved?: SavedLineProps | null;
};

/** On the video at the bottom: who is climbing, on what, and where. */
export function VideoNames({
  name,
  face,
  climbName,
  climbLine,
  audience,
  onOpenClimb,
  place,
  gym,
  line,
  note,
  isWrong = false,
  action,
  answers = [],
  follow,
  saved,
}: VideoNamesProps) {
  const { t } = useTranslation('video');
  const where = line ? null : place;
  const gymThere = where ? gym : null;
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
  const whereWords = (
    <CompareText
      variant="footnote"
      color={storyColors.progress}
      // A size is at the end of its line, and has to stay readable in large text. A gym's page has the whole name.
      numberOfLines={gymThere ? 1 : 2}
      accessibilityLabel={where ? spokenSize(where, t) : undefined}
      style={[overVideo.words, styles.quiet, styles.shrinks]}
    >
      {where}
    </CompareText>
  );
  return (
    <View style={styles.names}>
      {saved ? <SavedLine {...saved} /> : null}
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
        {action ? <SmallButton {...action} /> : follow}
      </View>
      {onOpenClimb ? (
        <PressableSurface
          onPress={onOpenClimb}
          feedback="opacity"
          hitSlop={{ top: spacing[2] + CLIMB_AIR, bottom: gymThere && !audience ? 0 : UP_TO_CLIMB }}
          accessibilityRole="button"
          accessibilityLabel={spokenClimb}
          accessibilityHint={t('player.openClimbHint')}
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
      {audience ? (
        <View style={styles.onlyWords}>
          <CompareText variant="footnote" color={storyColors.progress} style={overVideo.words}>
            {audience}
          </CompareText>
        </View>
      ) : null}
      {gymThere ? (
        <PressableSurface
          onPress={gymThere.onOpen}
          feedback="opacity"
          hitSlop={{ top: audience ? 0 : UP_TO_CLIMB, bottom: UNDER_NAMES }}
          accessibilityRole="button"
          accessibilityLabel={t('player.openGym', { gym: gymThere.name })}
          accessibilityValue={{ text: where ?? '' }}
          style={styles.gym}
        >
          {whereWords}
          <Icon name="chevron.right" size={10} weight="semibold" color={storyColors.progress} />
        </PressableSurface>
      ) : null}
      {where && !gymThere ? <View style={styles.onlyWords}>{whereWords}</View> : null}
      {line || note ? (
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
          {note ? (
            <CompareText variant="footnote" color={storyColors.progress} style={overVideo.words}>
              {note}
            </CompareText>
          ) : null}
        </View>
      ) : null}
      {answers.length > 0 ? (
        <View style={styles.answers}>
          {answers.map((button) => (
            <SmallButton key={button.title} {...button} />
          ))}
        </View>
      ) : null}
    </View>
  );
}

const SmallButton = (button: Pick<ButtonProps, 'title' | 'onPress'>) => (
  <Button
    {...button}
    variant="tonal"
    over="content"
    size="small"
    maxFontSizeMultiplier={COMPARE_TEXT_SCALE}
    minHeight={44}
  />
);

const styles = StyleSheet.create({
  // A finger between the buttons, or on plain words, is on the video.
  names: { gap: GAP, paddingBottom: UNDER_NAMES, pointerEvents: 'box-none' },
  climber: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: spacing[2], pointerEvents: 'box-none' },
  who: { flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: spacing[2], pointerEvents: 'none' },
  state: { gap: GAP },
  answers: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: spacing[2],
    pointerEvents: 'box-none',
  },
  onlyWords: { pointerEvents: 'none' },
  climb: { marginVertical: CLIMB_AIR, flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  /** The room of its words and no more: beside them a finger is on the video, and the names stand where they do without a gym. */
  gym: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: spacing[1] },
  shrinks: { flexShrink: 1 },
  keeps: { flexShrink: 0 },
  quiet: { opacity: 0.8 },
});
