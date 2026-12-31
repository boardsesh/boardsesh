import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import type { DoneTile as Tile } from '../../lib/attempts/import-wizard/done-rows';
import type { Archive } from '../../lib/attempts/use-archive';
import { realClimbName } from '../../lib/climb-name';
import { borderRadius, spacing } from '../../theme/tokens';
import { AppMenu } from '../AppMenu';
import { AttemptStill } from '../attempts/AttemptStill';
import { useReviewText } from '../attempts/review-text';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { storyColors as colors } from '../story-player/story-palette';
import { Text } from '../Text';
import { useAttemptGrade } from '../your-videos/AttemptGrade';
import { useCheckText } from './use-check-text';

export type DoneTileProps = Tile & {
  archive: Archive;
  /** Each stable. */
  onOpen: (id: string) => void;
  onUndo: (id: string) => void;
  onUndoTrim: (id: string) => void;
};
type ViewProps = DoneTileProps & { grade: { label: string; color: string } | null };

/** Two lines of the name and one of the grade, so the outcomes of a row stand on one line. */
const WORDS_HEIGHT = 62;
const FOOT_HEIGHT = 44;
/** The menu's target goes a little into the gap beside the tile, which leaves the outcome its room. */
const MENU_OUTSET = 6;
const MENU_ROOM = (Platform.OS === 'android' ? 48 : 44) - MENU_OUTSET;
/** The outcome gets a little smaller before it is cut. */
const SMALLEST_OUTCOME = 0.8;

type MenuProps = { id: string; label: string; onUndo: () => void; onUndoTrim: (() => void) | null };

function FiledMenu({ id, label, onUndo, onUndoTrim }: MenuProps) {
  const { t } = useTranslation('video');
  const isTrimmed = onUndoTrim !== null;
  const actions = useMemo(
    () => [
      { label: t('bulk.undo'), systemIcon: 'arrow.uturn.backward' },
      ...(isTrimmed ? [{ label: t('check.undoTrim'), systemIcon: 'scissors' }] : []),
    ],
    [t, isTrimmed],
  );
  return (
    <AppMenu
      iconName="more"
      iconAppearance="plain"
      iconColor={colors.label}
      accessibilityLabel={label}
      menuKey={id}
      actions={actions}
      onSelectIndex={(index) => (index === 0 ? onUndo() : onUndoTrim?.())}
    />
  );
}

/** One saved video: its still, its climb and what it is. The words stand under the still, never on it. */
export const DoneTileView = memo(function DoneTileView(props: ViewProps) {
  const { archive, clip, filed, grade, onOpen, onUndo, onUndoTrim } = props;
  const { t } = useTranslation('video');
  const { t: session } = useTranslation('session');
  const { clock } = useReviewText();
  const textOf = useCheckText();
  const { fontScale } = useWindowDimensions();
  const { id, outcome, undated, recordedAt } = clip;
  const name = realClimbName(clip.climbName) || session('detail.unknownClimb');
  const what = outcome === 'send' ? t('bulk.ascent') : t('bulk.attempt');
  const time = undated ? t('bulk.unknown') : clock(recordedAt);
  const filmed = undated ? time : t('share.filmed', { when: time });
  const doubt = filed?.isDoubted && filed.doubtReason ? textOf(filed.doubtReason) : null;
  const climb = [name, grade?.label].filter(Boolean).join(' ');
  const open = () => onOpen(id);
  return (
    <View>
      <View>
        <PressableSurface
          onPress={open}
          feedback="opacity"
          accessibilityRole="button"
          accessibilityLabel={[climb, what, filmed, doubt].filter(Boolean).join(', ')}
          testID={`done-video-${id}`}
        >
          <AttemptStill archive={archive} attempt={clip} style={styles.still} />
          <View style={{ minHeight: WORDS_HEIGHT * Math.max(1, fontScale) }}>
            <Text variant="subheadline" emphasized color={colors.label} numberOfLines={2}>
              {name}
            </Text>
            {grade ? (
              <Text variant="subheadline" emphasized color={grade.color}>
                {grade.label}
              </Text>
            ) : null}
          </View>
          <View style={[styles.foot, filed && styles.besideMenu]}>
            <Icon name={outcome === 'send' ? 'tick.fill' : 'circle'} size={14} color={colors.label} />
            <Text
              variant="footnote"
              color={colors.secondaryLabel}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={SMALLEST_OUTCOME}
              style={styles.shrinks}
            >
              {what}
            </Text>
          </View>
        </PressableSurface>
        {filed ? (
          <View style={styles.menu}>
            <FiledMenu
              id={id}
              label={t('wizard.done.options', { name, time })}
              onUndo={() => onUndo(id)}
              onUndoTrim={filed.trimmedMs === null ? null : () => onUndoTrim(id)}
            />
          </View>
        ) : null}
      </View>
      {doubt ? (
        // Said with the video above, which a tap here opens too.
        <PressableSurface
          onPress={open}
          feedback="opacity"
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={styles.doubt}
          testID={`done-doubt-${id}`}
        >
          <Icon name="warning" size={14} color={colors.label} />
          <Text variant="footnote" emphasized color={colors.label} style={styles.shrinks}>
            {doubt}
          </Text>
        </PressableSurface>
      ) : null}
    </View>
  );
});

/** With the grade from the phone's own catalogue. */
export const DoneTile = memo(function DoneTile(props: DoneTileProps) {
  return <DoneTileView {...props} grade={useAttemptGrade(props.clip)} />;
});

const styles = StyleSheet.create({
  still: {
    width: '100%',
    height: undefined,
    aspectRatio: 3 / 4,
    borderRadius: borderRadius.lg,
    borderCurve: 'continuous',
    marginBottom: spacing[1],
  },
  foot: { flexDirection: 'row', alignItems: 'center', gap: spacing[1], minHeight: FOOT_HEIGHT },
  besideMenu: { paddingRight: MENU_ROOM },
  menu: { position: 'absolute', right: -MENU_OUTSET, bottom: 0, minHeight: FOOT_HEIGHT, justifyContent: 'center' },
  shrinks: { flexShrink: 1 },
  doubt: { flexDirection: 'row', gap: spacing[1], paddingBottom: spacing[2] },
});
