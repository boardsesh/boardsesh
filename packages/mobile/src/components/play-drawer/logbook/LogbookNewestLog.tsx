import { memo, type ComponentRef, type ReactNode, type Ref } from 'react';
import { StyleSheet, View } from 'react-native';
import { Avatar } from '../../Avatar';
import { Text } from '../../Text';
import { Icon } from '../../Icon';
import { NavigationChevron } from '../../NavigationChevron';
import { PressableSurface } from '../../PressableSurface';
import { LogbookHeadline } from './LogbookHeadline';
import { LogbookNote, LogbookNoteGap } from './LogbookNotePrompt';
import type { AscentStatusValue } from '../../../lib/ascent-status-utils';
import { useTheme } from '../../../providers/theme-provider';
import { spacing } from '../../../theme/tokens';

const AVATAR_SIZE = 44;
const CHEVRON_SIZE = 16;

/** What stands under the log: its note, the gap where one would go, or nothing yet. */
export type NewestLogNote =
  | { kind: 'note'; text: string; onPress?: () => void }
  | {
      kind: 'gap';
      question: string;
      onPress: () => void;
      viewRef?: Ref<ComponentRef<typeof View>>;
      onLayout?: () => void;
    }
  | { kind: 'none' };

/** Likes and replies other climbers left on the log, and the way to read them. */
export type NewestLogSocial = { label: string; accessibilityLabel: string; onPress: () => void };

export type LogbookNewestLogProps = {
  climberName: string | null;
  avatarUrl: string | null;
  status: AscentStatusValue;
  /** "Sent in 3". */
  result: string;
  /** "40° · Thu 29 Oct". */
  place: string;
  /** What the newest log alone would hide, or null. */
  story: string | null;
  note: NewestLogNote;
  /** The videos on the log, at the card's trailing edge. A slot: it reads the network, this card does not. */
  videos?: ReactNode;
  /** Left out when nobody has liked the log or replied to it. */
  social?: NewestLogSocial | null;
  /** The full history's row, or null where there is no sheet to open. */
  seeAll: { label: string; onPress: () => void } | null;
};

/**
 * The climber's newest log on the climb, as the Logbook card draws it. Props
 * only, so the stories can show every state without an account.
 */
export const LogbookNewestLog = memo(function LogbookNewestLog({
  climberName,
  avatarUrl,
  status,
  result,
  place,
  story,
  note,
  videos,
  social = null,
  seeAll,
}: LogbookNewestLogProps) {
  const { systemColors } = useTheme();
  return (
    <View>
      <View style={styles.log}>
        {/* The card is the climber's own, so their photo says nothing more to a screen reader. */}
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Avatar uri={avatarUrl} name={climberName} size={AVATAR_SIZE} />
        </View>
        <View style={styles.words}>
          <View style={styles.lines}>
            <LogbookHeadline status={status} text={result} />
            <Text variant="footnote" color={systemColors.secondaryLabel}>
              {place}
            </Text>
            {story ? (
              <Text variant="footnote" color={systemColors.secondaryLabel}>
                {story}
              </Text>
            ) : null}
          </View>
          {note.kind === 'note' ? <LogbookNote note={note.text} onPress={note.onPress} /> : null}
          {note.kind === 'gap' ? (
            <LogbookNoteGap
              question={note.question}
              onPress={note.onPress}
              viewRef={note.viewRef}
              onLayout={note.onLayout}
            />
          ) : null}
          {social ? (
            <PressableSurface
              testID="logbook-social"
              onPress={social.onPress}
              feedback="opacity"
              accessibilityRole="button"
              accessibilityLabel={social.accessibilityLabel}
              style={styles.social}
            >
              <Icon name="favorite" size={CHEVRON_SIZE} color={systemColors.secondaryLabel} />
              <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.seeAllLabel}>
                {social.label}
              </Text>
              <NavigationChevron size={CHEVRON_SIZE} color={systemColors.secondaryLabel} />
            </PressableSurface>
          ) : null}
        </View>
        {videos}
      </View>
      {seeAll ? (
        <PressableSurface
          testID="logbook-see-all"
          onPress={seeAll.onPress}
          feedback="opacity"
          accessibilityRole="button"
          accessibilityLabel={seeAll.label}
          style={styles.seeAll}
        >
          <Text emphasized variant="subheadline" style={styles.seeAllLabel}>
            {seeAll.label}
          </Text>
          <NavigationChevron size={CHEVRON_SIZE} color={systemColors.secondaryLabel} />
        </PressableSurface>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  log: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing[3],
  },
  words: {
    flex: 1,
    gap: spacing[2],
  },
  lines: {
    gap: 2,
  },
  social: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    minHeight: 44,
  },
  seeAll: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[2],
    minHeight: 44,
    marginTop: spacing[1],
  },
  seeAllLabel: {
    flex: 1,
  },
});
