import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import type { DoneTile as Tile } from '../../lib/attempts/import-wizard/done-rows';
import type { Archive } from '../../lib/attempts/use-archive';
import { realClimbName } from '../../lib/climb-name';
import { borderRadius, spacing } from '../../theme/tokens';
import { AppMenu } from '../AppMenu';
import { AttemptStill } from '../attempts/AttemptStill';
import { TILE_SIDE } from '../attempts/use-attempt-picture';
import { useReviewText } from '../attempts/review-text';
import { Icon } from '../Icon';
import { LargeContentViewer } from '../LargeContentViewer';
import { PressableSurface } from '../PressableSurface';
import { storyColors as colors } from '../story-player/story-palette';
import { Text } from '../Text';
import { formatClock } from '../video-compare/format-clock';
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

/** Each of the two lines under the still, at the default text size. */
const LINE = 20;
const TARGET = Platform.OS === 'android' ? 48 : 44;
/** The menu's target goes into the gap beside the tile, so that its dots stand at the edge of the still. */
const MENU_OUTSET = 12;
/** What the dots themselves take of the line. */
const MENU_ROOM = 20;

/** What the grid has no room for. A line of the menu, and said aloud with the tile. */
type Fact = { label: string; systemIcon: string };

type MenuProps = {
  id: string;
  label: string;
  /** About how it was filed, over what can be taken back. */
  facts: readonly Fact[];
  onUndo: () => void;
  onUndoTrim: (() => void) | null;
};

function FiledMenu({ id, label, facts, onUndo, onUndoTrim }: MenuProps) {
  const { t } = useTranslation('video');
  const rows = [
    ...facts.map((fact) => ({ ...fact, disabled: true, run: null })),
    { label: t('bulk.undo'), systemIcon: 'arrow.uturn.backward', dividerBefore: facts.length > 0, run: onUndo },
    ...(onUndoTrim ? [{ label: t('check.undoTrim'), systemIcon: 'scissors', run: onUndoTrim }] : []),
  ];
  return (
    <AppMenu
      iconName="more"
      iconAppearance="plain"
      iconColor={colors.label}
      accessibilityLabel={label}
      menuKey={id}
      actions={rows.map(({ run: _run, ...action }) => action)}
      onSelectIndex={(index) => rows[index]?.run?.()}
    />
  );
}

/**
 * One saved video: its still, and two lines under it that are as high for every video, so the rows stay even. The
 * words are never on the still.
 */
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
  const facts: Fact[] = [];
  if (doubt) {
    facts.push({ label: doubt, systemIcon: 'exclamationmark.triangle' });
  }
  if (filed) {
    facts.push({ label: textOf(filed.reason), systemIcon: 'book' });
    if (filed.trimmedMs !== null) {
      const length = formatClock(filed.trimmedMs / 1000);
      facts.push({ label: t('check.trimmed', { time: length }), systemIcon: 'info.circle' });
    }
  }
  const climb = [name, grade?.label].filter(Boolean).join(' ');
  const line = LINE * Math.max(1, fontScale);
  // Half of the menu's target is over the middle of the second line, and the other half is under it.
  const under = Math.max(spacing[2], (TARGET - line) / 2);
  const glyph = outcome === 'send' ? 'tick.fill' : 'circle';
  const open = () => onOpen(id);
  return (
    <View style={{ paddingBottom: under }}>
      <PressableSurface
        onPress={open}
        feedback="opacity"
        accessibilityRole="button"
        accessibilityLabel={[climb, what, filmed, ...facts.map((fact) => fact.label)].filter(Boolean).join(', ')}
        testID={`done-video-${id}`}
      >
        <AttemptStill archive={archive} attempt={clip} style={styles.still} longestSide={TILE_SIDE} />
        <LargeContentViewer title={climb} onActivate={open}>
          <Text variant="subheadline" emphasized color={colors.label} numberOfLines={1}>
            {name}
          </Text>
        </LargeContentViewer>
        <View style={[styles.second, { height: line }, filed && styles.besideMenu]}>
          {grade ? (
            <Text variant="subheadline" emphasized color={grade.color} style={styles.whole}>
              {grade.label}
            </Text>
          ) : null}
          <View style={[styles.outcome, { height: line }]}>
            <View style={[styles.glyph, { height: line }]}>
              <Icon name={doubt ? 'warning' : glyph} size={13} color={colors.label} />
            </View>
            <Text variant="caption1" color={colors.secondaryLabel} style={[styles.whole, { lineHeight: LINE }]}>
              {what}
            </Text>
          </View>
        </View>
      </PressableSurface>
      {filed ? (
        <View style={[styles.menu, { bottom: under + line / 2 - TARGET / 2 }]}>
          <FiledMenu
            id={id}
            label={t('wizard.done.options', { name, time })}
            facts={facts}
            onUndo={() => onUndo(id)}
            onUndoTrim={filed.trimmedMs === null ? null : () => onUndoTrim(id)}
          />
        </View>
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
  second: { flexDirection: 'row', alignItems: 'center', gap: spacing[1] },
  besideMenu: { paddingRight: MENU_ROOM },
  // Never cut. The grade has the room first.
  whole: { flexShrink: 0 },
  // A word that has no room beside its glyph goes to a next line, which is out of sight. The glyph stays.
  outcome: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', columnGap: 3, overflow: 'hidden' },
  glyph: { justifyContent: 'center' },
  menu: { position: 'absolute', right: -MENU_OUTSET, height: TARGET, justifyContent: 'center' },
});
