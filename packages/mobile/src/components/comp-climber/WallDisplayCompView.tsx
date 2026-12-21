import { memo } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import type { CompViewerDivision, CompViewerModel } from '../../lib/comps/comp-viewer-types';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { ClimbListThumbnail } from '../ClimbListThumbnail';
import { Text } from '../Text';
import type { CompBoard } from '../comp-setup/use-comp-board';
import { CompLives } from './CompLives';
import { CompPodium } from './CompWatchRows';
import { entrantLabel, formatCompTime, placeLabel } from './comp-climber-text';

/** Rows per division column: the iPad is read from 3–5 m and never scrolls. */
const ROWS_SHOWN = 8;
/** Board art width over height, the Kilter and Tension portrait frame. */
const ART_ASPECT = 0.8;
/** The wall display's Exit and Settings sit in the top leading corner: the band above the content keeps them off the climb. */
const CONTROLS_BAND = 64;

export type WallDisplayCompViewProps = {
  model: CompViewerModel;
  board: CompBoard | null;
};

const DivisionColumn = memo(function DivisionColumn({ division }: { division: CompViewerDivision }) {
  const { t } = useTranslation('comps');
  const { systemColors, brandColors } = useTheme();
  const rows = division.rows.slice(0, ROWS_SHOWN);
  return (
    <View style={[styles.column, { backgroundColor: systemColors.secondaryBackground }]}>
      <Text variant="title3" accessibilityRole="header">
        {division.name}
      </Text>
      <Text variant="subheadline" color={systemColors.secondaryLabel}>
        {division.joinsAtClimb !== null
          ? t('climber.screen.joinsAt', { position: division.joinsAtClimb })
          : t('climber.screen.stillIn', { count: division.stillInCount })}
      </Text>
      {rows.map((row) => (
        <View key={row.entrant.entrantUuid} style={styles.columnRow}>
          <Text variant="headline" color={systemColors.secondaryLabel} style={styles.place}>
            {placeLabel(row, t) ?? ''}
          </Text>
          <Text
            variant="title3"
            numberOfLines={1}
            style={styles.flex}
            color={row.onMat ? brandColors.primary : systemColors.label}
          >
            {entrantLabel(row.entrant, t)}
          </Text>
          {row.status === 'in' || row.status === 'through' ? <CompLives lives={row.lives} size={14} /> : null}
        </View>
      ))}
    </View>
  );
});

/**
 * The iPad wall display while its board runs a comp (epic #8916, slice 7):
 * full screen, read from across the gym. The climb on the wall with nothing
 * over it, who is on the mat with their lives, the next two, a column per
 * division, and podiums once a category is over.
 *
 * SEAM(slice 4, #8926): the web kiosk builds its comp screens with
 * `buildCompScreenModel` from `@boardsesh/kiosk`, which is not in this
 * branch's base. This view reads the climber model (`buildCompViewerModel`)
 * instead; its fields map one to one (climb → climb, upNow + upNext →
 * upNow, divisions → field.columns, results → podium). Once #8926 is in the
 * base, build the model with `buildCompScreenModel` and keep this layout.
 */
export const WallDisplayCompView = memo(function WallDisplayCompView({ model, board }: WallDisplayCompViewProps) {
  const { t, i18n } = useTranslation('comps');
  const { systemColors } = useTheme();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const artHeight = Math.round(height * 0.58);
  const art = { width: Math.round(artHeight * ART_ASPECT), height: artHeight };
  const { climb, upNow, upNext, focus, call } = model;
  const nextTime = model.nextCategory ? formatCompTime(model.nextCategory.startAt, i18n.language) : null;
  const over = model.stage === 'finished' || model.stage === 'between';
  return (
    <View
      style={[styles.root, { backgroundColor: systemColors.background, paddingTop: insets.top + CONTROLS_BAND }]}
      testID="wall-display-comp"
    >
      <View style={styles.top}>
        {climb && board && climb.frames ? (
          <ClimbListThumbnail
            climbUuid={climb.climbUuid}
            frames={climb.frames}
            boardName={board.boardName}
            layoutId={board.layoutId}
            sizeId={board.sizeId}
            setIds={board.setIds}
            mirrored={climb.mirrored}
            size={art}
            renderWidth={Math.min(width, art.width * 2)}
          />
        ) : null}
        <View style={styles.rail}>
          <Text variant="title2" color={systemColors.secondaryLabel}>
            {model.compName}
          </Text>
          {focus ? (
            <Text variant="largeTitle">{t('climber.categoryLine', { name: focus.name, angle: focus.angle })}</Text>
          ) : null}
          {climb ? (
            <Text variant="title1">
              {climb.gradeLabel
                ? t('climber.climbWithGrade', { position: climb.position, grade: climb.gradeLabel })
                : t('climber.climb', { position: climb.position })}
            </Text>
          ) : null}
          {model.stage === 'break' ? <Text variant="title2">{t('climber.screen.break')}</Text> : null}
          {model.stage === 'finished' ? <Text variant="title1">{t('climber.screen.finished')}</Text> : null}
          {upNow && model.stage === 'live' ? (
            <View style={styles.upNow}>
              <Text variant="title3" color={systemColors.secondaryLabel}>
                {t('climber.screen.upNow')}
              </Text>
              <Text variant="largeTitle" numberOfLines={1} adjustsFontSizeToFit>
                {entrantLabel(upNow.entrant, t)}
              </Text>
              <CompLives lives={upNow.lives} size={28} />
            </View>
          ) : null}
          {model.stage === 'live'
            ? upNext.map((name, index) => (
                <Text key={name.entrantUuid} variant="title2" numberOfLines={1}>
                  {`${index === 0 ? t('climber.screen.next') : t('climber.screen.then')}: ${entrantLabel(name, t)}`}
                </Text>
              ))
            : null}
          {model.nextCategory && nextTime && model.stage !== 'live' ? (
            <Text variant="title3" color={systemColors.secondaryLabel}>
              {t('climber.screen.nextUp', { category: model.nextCategory.name, time: nextTime })}
            </Text>
          ) : null}
          {call ? (
            <View style={[styles.call, { borderColor: systemColors.separator }]} accessibilityLiveRegion="polite">
              <Text variant="title1">{t(`climber.call.${call.kind}`, { name: entrantLabel(call.entrant, t) })}</Text>
            </View>
          ) : null}
        </View>
      </View>
      <View style={styles.columns}>
        {over
          ? model.results.slice(0, 1).flatMap((result) =>
              result.divisions
                .filter((division) => division.podium.length > 0)
                .map((division) => (
                  <View key={division.divisionUuid} style={styles.flex}>
                    <CompPodium categoryName={result.category.name} division={division} />
                  </View>
                )),
            )
          : model.divisions.map((division) => <DivisionColumn key={division.divisionUuid} division={division} />)}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  root: { flex: 1, padding: spacing[6], gap: spacing[5] },
  top: { flexDirection: 'row', gap: spacing[6], alignItems: 'flex-start' },
  rail: { flex: 1, minWidth: 0, gap: spacing[3] },
  upNow: { gap: spacing[2], marginTop: spacing[3] },
  call: { borderWidth: 2, borderRadius: borderRadius.lg, padding: spacing[4], marginTop: spacing[3] },
  columns: { flex: 1, flexDirection: 'row', gap: spacing[4] },
  column: { flex: 1, minWidth: 0, borderRadius: borderRadius.lg, padding: spacing[4], gap: spacing[2] },
  columnRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  place: { width: 40 },
  flex: { flex: 1, minWidth: 0 },
});
