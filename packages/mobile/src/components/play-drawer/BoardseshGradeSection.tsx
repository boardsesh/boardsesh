import { PressableSurface } from '../PressableSurface';
import { memo, useCallback, useMemo } from 'react';
import { View, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import * as Haptics from 'expo-haptics';
import { Text } from '../Text';
import { Icon } from '../Icon';
import { DumbbellByAngleChart } from './DumbbellByAngleChart';
import { buildDumbbellByAngleModel } from './by-angle-comparison';
import { buildAngleGradeBars } from './community-utils';
import { useBoardseshGrade, useBoardseshGradesForAngles, useClimbStatsHistory } from '../../lib/graphql/hooks';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { useIsOffline } from '../../hooks/use-is-offline';
import { useTheme } from '../../providers/theme-provider';
import { withAlpha } from '../../theme/colors';
import { iosSystemColors } from '../../theme/ios-colors';
import { spacing, borderRadius } from '../../theme/tokens';
import { getBoardCapabilities } from '@boardsesh/board-config';
import { buildBoardseshGradeView, buildCorrection, buildTrustBand } from './boardsesh-grade-utils';
import { ESTIMATE_PREFIX, renderDifficulty } from '../../lib/boardsesh-grade-display';
import { useDrawerMyGrade } from '../../hooks/use-drawer-my-grade';
import type { IconName } from '../icon-map';
import type { GradeDisplayFormat } from '@boardsesh/play-view';

type BoardseshGradeSectionProps = {
  climbUuid: string;
  boardName: string;
  angle: number;
};

/**
 * One rung of the grade ladder: a provenance glyph, a wrapping label with an
 * optional detail line, and the grade itself pinned right.
 *
 * A vertical ladder rather than a third column in the shipped `correctionRow`
 * hero: that row is already two grades wide, and a label like "Angegebener
 * Grad" cannot sit beside "Boardsesh-Grad" at caption size without clipping.
 * Stacking lets each label wrap on its own.
 */
const GradeLadderRow = memo(function GradeLadderRow({
  icon,
  label,
  detail,
  grade,
  gradeColor,
}: {
  icon: IconName;
  label: string;
  detail?: string | null;
  grade: string;
  /** Omitted for every rung except the one the app is actually using for you. */
  gradeColor?: string;
}) {
  const { systemColors } = useTheme();
  return (
    <View style={styles.ladderRow}>
      <View style={styles.ladderGlyph}>
        <Icon name={icon} size={16} color={systemColors.secondaryLabel} />
      </View>
      <View style={styles.ladderLabel}>
        <Text variant="subheadline">{label}</Text>
        {detail ? (
          <Text variant="caption1" color={systemColors.secondaryLabel}>
            {detail}
          </Text>
        ) : null}
      </View>
      <Text
        variant="title3"
        style={[styles.ladderGrade, { color: gradeColor ?? systemColors.secondaryLabel }]}
        numberOfLines={1}
      >
        {grade}
      </Text>
    </View>
  );
});

/**
 * The climber's own grade for this climb, and how it sits against the number
 * the app would otherwise show (#4796, #4828).
 *
 * Renders nothing but a teaching CTA when they haven't graded it — that empty
 * state is the direct answer to #4796's real complaint, which was that nothing
 * anywhere told them the grade field on the tick form was the lever.
 *
 * Exactly ONE grade in the ladder carries a grade-ramp colour: the one the app
 * is using for you. Colouring every rung would make three numbers compete when
 * only one of them is answering the question "what grade is this climb".
 */
const YourGradeBlock = memo(function YourGradeBlock({
  climbUuid,
  angle,
  crowdLabel,
  boardSetsTheGrade,
  gradeFormat,
  boardName,
}: {
  climbUuid: string;
  angle: number;
  /** The grade the app would show without a personal one. Null where the board has none. */
  crowdLabel: string | null;
  /** True on Woods/MoonBoard, where the "crowd" number is really the setter's own. */
  boardSetsTheGrade: boolean;
  gradeFormat: GradeDisplayFormat;
  boardName: string;
}) {
  const { t } = useTranslation('climbs');
  const { systemColors } = useTheme();
  // Falls back to the device's own ticks table while the logbook is unresolved,
  // so the drawer shows the climber's grade offline too — the same grade the
  // on-device search placed this climb by.
  const myGrade = useDrawerMyGrade(boardName, climbUuid, angle);
  const mine = myGrade.status === 'set' ? renderDifficulty(myGrade.difficultyId, gradeFormat, boardName) : null;

  if (!mine) {
    // Never render the CTA while the logbook is still unknown — it would
    // invite someone to grade a climb they may already have graded.
    if (myGrade.status !== 'none') {
      return null;
    }
    return (
      <View style={styles.row}>
        <Icon name="add.fill" size={20} color={systemColors.accent} />
        <Text variant="subheadline" color={systemColors.accent} style={styles.flexText}>
          {t('boardseshGrade.yours.emptyBody')}
        </Text>
      </View>
    );
  }

  const agrees = crowdLabel != null && crowdLabel === mine.label;
  return (
    <View style={styles.ladder}>
      <GradeLadderRow
        icon="person"
        label={t('boardseshGrade.yours.label')}
        detail={t('boardseshGrade.yours.meta', { angle })}
        grade={mine.label}
        gradeColor={mine.color}
      />
      {crowdLabel ? (
        <GradeLadderRow
          icon="people"
          // On Woods and MoonBoard the number comes straight out of the
          // manufacturer's own app, so calling it a "community grade" would be
          // a lie. "Board grade" rather than "Setter's grade" because the data
          // carries no setter attribution to claim — and rather than the
          // earlier "Set at", which read as a date and which the French and
          // German translators each resolved differently, proving it ambiguous.
          label={boardSetsTheGrade ? t('boardseshGrade.yours.boardGrade') : t('boardseshGrade.yours.community')}
          grade={crowdLabel}
        />
      ) : null}
      {agrees ? (
        <Text variant="footnote" color={systemColors.secondaryLabel}>
          {t('boardseshGrade.yours.matches')}
        </Text>
      ) : null}
    </View>
  );
});

export const BoardseshGradeSection = memo(function BoardseshGradeSection({
  climbUuid,
  boardName,
  angle,
}: BoardseshGradeSectionProps) {
  const { t } = useTranslation('climbs');
  const { t: tCommon } = useTranslation('common');
  const { gradeFormat } = useGradeFormat();
  const { brandColors, systemColors } = useTheme();
  // The cheap boolean, not the whole snapshot — see BetaVideosSection: a memo'd
  // drawer section must not re-render on every probe tick.
  const effectiveOffline = useIsOffline();

  // MoonBoard and Woods have no community grade data in our feed, so skip the
  // fetch (see the crowdGrade row of the board-capability table).
  const noCrowdGrade = !getBoardCapabilities(boardName).crowdGrade;
  // MoonBoard is the exception that still has a row worth fetching: a problem
  // graded at only one of the board's two fixed angles carries a
  // `moonboard_angle_estimate` at the other, and a `moonboard-wide-angles`
  // angle outside both carries a rougher `moonboard_wide_angle_estimate`.
  // Neither is a crowd grade — the capability stays false — so only the
  // singular grade is fetched, never the crowd history or the per-angle
  // series behind the dumbbell.
  const isMoonboard = boardName.toLowerCase() === 'moonboard';
  const fetchGrade = !noCrowdGrade || isMoonboard;
  const {
    data: grade,
    isLoading,
    isError,
    refetch,
  } = useBoardseshGrade(boardName, climbUuid, angle, {
    enabled: fetchGrade,
  });

  const view = useMemo(
    () => buildBoardseshGradeView(boardName, grade ?? null, gradeFormat),
    [boardName, grade, gradeFormat],
  );

  // Progressive enhancement — the crowd (community) series feeds the hero's
  // "this board" number and the dumbbell's rings. Loading/error render nothing;
  // the section's own loading/error stays owned by the singular grade above.
  const { data: history } = useClimbStatsHistory(boardName, noCrowdGrade ? null : climbUuid);
  const crowdBars = useMemo(
    () => buildAngleGradeBars(history, gradeFormat, boardName),
    [history, gradeFormat, boardName],
  );
  const crowdDifficulty = useMemo(
    () => crowdBars.find((bar) => bar.angle === angle)?.difficulty ?? null,
    [crowdBars, angle],
  );

  // The cross-board Boardsesh series per angle → the dumbbell's diamonds.
  const { data: angleRows } = useBoardseshGradesForAngles(boardName, climbUuid, { enabled: !noCrowdGrade });
  const dumbbellRows = useMemo(
    () => buildDumbbellByAngleModel(angleRows ?? [], crowdBars, gradeFormat, boardName),
    [angleRows, crowdBars, gradeFormat, boardName],
  );

  // The correction only exists for a real cross-board grade with a crowd number
  // at this angle. Setter-only / no-crowd-grade / local-only never carry one.
  const correction = useMemo(() => {
    if (view.kind !== 'confirmed' && view.kind !== 'provisional') {
      return null;
    }
    if (!view.universal) {
      return null;
    }
    return buildCorrection(crowdDifficulty, view.gradeValue, gradeFormat, boardName);
  }, [view, crowdDifficulty, gradeFormat, boardName]);

  const handleRetry = useCallback(() => {
    void Haptics.selectionAsync();
    void refetch();
  }, [refetch]);

  if (fetchGrade && isLoading) {
    return <View style={[styles.skeleton, styles.skeletonBlock, { backgroundColor: systemColors.tertiaryFill }]} />;
  }

  // Nothing can reach us and no grade is cached. A tappable "Couldn't load"
  // row invites a retry that cannot land, and falling through to the
  // setter-only view would assert something we never got to ask about. One
  // muted line instead — the global connectivity banner owns the recovery.
  if (fetchGrade && effectiveOffline && !grade) {
    return (
      <View style={styles.row}>
        <Text variant="subheadline" color={systemColors.secondaryLabel}>
          {tCommon('mobile.connectivity.needsConnection')}
        </Text>
      </View>
    );
  }

  if (fetchGrade && isError) {
    return (
      <PressableSurface
        onPress={handleRetry}
        style={styles.row}
        accessibilityRole="button"
        accessibilityLabel={t('boardseshGrade.loadError')}
      >
        <Icon name="refresh" size={20} color={systemColors.accent} />
        <Text variant="subheadline" color={systemColors.accent}>
          {t('boardseshGrade.loadError')}
        </Text>
      </PressableSurface>
    );
  }

  if (view.kind === 'moonboardAngleEstimate') {
    // A MoonBoard problem set at one angle, shown at the other. Same muted,
    // `≈`-marked, seal-free treatment as a projected angle, but its own
    // sentence: this number was worked out from the problem's grade at the
    // board's other angle, not from a crowd. No dumbbell — MoonBoard has no
    // crowd series to put beside it.
    return (
      <View style={styles.container}>
        <View style={styles.singleHero}>
          <Text variant="caption1" color={systemColors.secondaryLabel}>
            {t('boardseshGrade.moonboardAngle.label')}
          </Text>
          <Text emphasized variant="title1" style={[styles.gradeValue, { color: withAlpha(view.grade.color, 0.75) }]}>
            {`${ESTIMATE_PREFIX}${view.grade.label}`}
          </Text>
        </View>
        <View style={styles.row}>
          <Icon name="angle" size={18} color={systemColors.secondaryLabel} />
          <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.flexText}>
            {view.range
              ? t('boardseshGrade.moonboardAngle.bodyRange', { low: view.range.low, high: view.range.high })
              : t('boardseshGrade.moonboardAngle.body')}
          </Text>
        </View>
      </View>
    );
  }

  if (view.kind === 'moonboardWideAngleEstimate') {
    // A MoonBoard problem shown at a `moonboard-wide-angles` angle outside the
    // board's own two fixed angles. Same muted, `≈`-marked, seal-free
    // treatment, but its own, more hedged sentence: MoonBoard has almost no
    // real evidence at this angle, so the number was borrowed from how OTHER
    // boards typically change at this kind of angle — not measured on
    // MoonBoard itself. No dumbbell — MoonBoard has no crowd series.
    return (
      <View style={styles.container}>
        <View style={styles.singleHero}>
          <Text variant="caption1" color={systemColors.secondaryLabel}>
            {t('boardseshGrade.moonboardWideAngle.label')}
          </Text>
          <Text emphasized variant="title1" style={[styles.gradeValue, { color: withAlpha(view.grade.color, 0.75) }]}>
            {`${ESTIMATE_PREFIX}${view.grade.label}`}
          </Text>
        </View>
        <View style={styles.row}>
          <Icon name="angle" size={18} color={systemColors.secondaryLabel} />
          <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.flexText}>
            {view.range
              ? t('boardseshGrade.moonboardWideAngle.bodyRange', { low: view.range.low, high: view.range.high })
              : t('boardseshGrade.moonboardWideAngle.body')}
          </Text>
        </View>
      </View>
    );
  }

  if (view.kind === 'noCrowdGrade') {
    // This branch is everything a Woods or MoonBoard climber sees — i.e. all
    // either reporter of #4796/#4828 ever saw. Their own grade goes ABOVE the
    // "no community data" line, because on these boards it is the only grade
    // anyone has actually pulled on.
    const resolveBoardseshGradeSection = () => {
      if (view.boardName === 'woods') {
        return t('boardseshGrade.woodsBody');
      }
      if (view.boardName === 'spray') {
        return t('boardseshGrade.sprayBody');
      }
      return t('boardseshGrade.moonboardBody');
    };
    return (
      <View style={styles.container}>
        <YourGradeBlock
          climbUuid={climbUuid}
          angle={angle}
          crowdLabel={null}
          boardSetsTheGrade
          gradeFormat={gradeFormat}
          boardName={boardName}
        />
        <View style={styles.row}>
          <Icon name="info" size={20} color={systemColors.secondaryLabel} />
          <Text variant="subheadline" color={systemColors.secondaryLabel} style={styles.flexText}>
            {/* Literal keys per board — the i18n linter rejects a computed t() key. */}
            {resolveBoardseshGradeSection()}
          </Text>
        </View>
      </View>
    );
  }

  if (view.kind === 'crossAngle') {
    // Nobody has climbed this angle. Show the projection, marked: `≈` on the
    // number, the grade colour kept (colour is content — see the design
    // guidelines), but one type size down from a measured grade, no confirmed
    // seal, and a sentence saying plainly where the number came from. The
    // by-angle chart stays, because it's the thing that makes the estimate
    // legible — the real angles are right there next to the projected one.
    return (
      <View style={styles.container}>
        <View style={styles.singleHero}>
          <Text variant="caption1" color={systemColors.secondaryLabel}>
            {t('boardseshGrade.estimate.label')}
          </Text>
          <Text emphasized variant="title1" style={[styles.gradeValue, { color: withAlpha(view.grade.color, 0.75) }]}>
            {`${ESTIMATE_PREFIX}${view.grade.label}`}
          </Text>
        </View>
        <View style={styles.row}>
          <Icon name="angle" size={18} color={systemColors.secondaryLabel} />
          <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.flexText}>
            {view.range
              ? t('boardseshGrade.estimate.bodyRange', { low: view.range.low, high: view.range.high })
              : t('boardseshGrade.estimate.body')}
          </Text>
        </View>
        {dumbbellRows.length >= 1 && (
          <View style={styles.histogram}>
            <DumbbellByAngleChart
              rows={dumbbellRows}
              headlineGrade={view.gradeValue}
              gradeFormat={gradeFormat}
              boardName={boardName}
              accessibilityLabel={t('boardseshGrade.byAngle')}
            />
          </View>
        )}
      </View>
    );
  }

  if (view.kind === 'setterOnly') {
    return (
      <View style={styles.container}>
        <View style={styles.setterHero}>
          <Text variant="caption1" color={systemColors.secondaryLabel}>
            {t('boardseshGrade.setterCall')}
          </Text>
          {view.grade && (
            <Text emphasized variant="title1" style={[styles.gradeValue, { color: systemColors.secondaryLabel }]}>
              {view.grade.label}
            </Text>
          )}
        </View>
        <Text variant="footnote" color={systemColors.secondaryLabel}>
          {t('boardseshGrade.trust.setter')}
        </Text>
      </View>
    );
  }

  // Confirmed / provisional from here down. Everything the hero + trust rows
  // need is projected off the narrowed `view` here in the main body — the JSX
  // below reads only these primitives, so TS's narrowing survives (it drops
  // inside nested closures) and the render stays a flat, memo-clean tree.
  const provisional = view.kind === 'provisional';
  const universal = view.universal;
  const heroGrade = view.grade;
  const showConfirmedSeal = view.kind === 'confirmed' && view.universal;
  const rangeLabel = view.kind === 'provisional' ? view.rangeLabel : null;
  const count = view.count;
  // Low/high labels for the trust line. When both bounds round to the same grade
  // there is no real range ("V4–V4"), so we show a single-grade line instead.
  const band = buildTrustBand(view.gradeLow, view.gradeHigh, heroGrade.label, gradeFormat, boardName);
  // The all-boards grade shows the two-grade span for a provisional read.
  const everywhereLabel = rangeLabel ?? heroGrade.label;
  // "About ½" for a provisional payoff; "½" when confirmed.
  const resolveAmount = () => {
    if (correction?.label) {
      if (provisional) {
        return t('boardseshGrade.hero.approx', {
          amount: correction.label,
        });
      }
      return correction.label;
    }
    return null;
  };
  const amount = resolveAmount();

  const seal = showConfirmedSeal ? (
    <Icon name="checkmark.seal.fill" size={22} color={iosSystemColors.systemGreen} />
  ) : null;

  const resolveBoardseshGradeSection2 = () => {
    if (!universal) {
      return (
        // Local-only: no cross-board number yet — one centred grade, no comparison.
        <View style={styles.singleHero}>
          <Text variant="caption1" color={systemColors.secondaryLabel}>
            {t('boardseshGrade.hero.thisBoardOnly')}
          </Text>
          <Text
            emphasized
            variant="largeTitle"
            style={[
              styles.gradeValue,
              {
                color: heroGrade.color,
              },
            ]}
          >
            {everywhereLabel}
          </Text>
          <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.centered}>
            {t('boardseshGrade.localOnlyNote')}
          </Text>
        </View>
      );
    }
    if (correction && correction.direction === 'equal') {
      return (
        // Crowd rounds equal to the cross-board grade: drop the comparison, say so.
        <View style={styles.singleHero}>
          <View style={styles.everywhereValue}>
            <Text
              emphasized
              variant="largeTitle"
              style={[
                styles.gradeValue,
                {
                  color: heroGrade.color,
                },
              ]}
            >
              {everywhereLabel}
            </Text>
            {seal}
          </View>
          <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.centered}>
            {t('boardseshGrade.matchesBoard')}
          </Text>
        </View>
      );
    }
    if (!correction) {
      return (
        // No crowd grade at this angle: show the cross-board grade alone.
        <View style={styles.singleHero}>
          <Text variant="caption1" color={systemColors.secondaryLabel}>
            {t('boardseshGrade.hero.everywhere')}
          </Text>
          <View style={styles.everywhereValue}>
            <Text
              emphasized
              variant="largeTitle"
              style={[
                styles.gradeValue,
                {
                  color: heroGrade.color,
                },
              ]}
            >
              {everywhereLabel}
            </Text>
            {seal}
          </View>
        </View>
      );
    }
    return (
      // Full correction: [THIS BOARD crowd] → [arrow] → [ALL BOARDS Boardsesh ✓].
      // The grey→coloured grades + the single payoff sentence carry the delta.
      <View style={styles.correctionRow}>
        <View style={styles.correctionSide}>
          <Text variant="caption1" color={systemColors.secondaryLabel}>
            {t('boardseshGrade.hero.thisBoard')}
          </Text>
          <Text
            emphasized
            variant="title1"
            style={[
              styles.gradeValue,
              {
                color: systemColors.secondaryLabel,
              },
            ]}
          >
            {correction.crowd.label}
          </Text>
        </View>

        <View style={styles.correctionArrow}>
          <Icon name="arrow.right" size={18} color={systemColors.secondaryLabel} />
        </View>

        <View style={styles.correctionSide}>
          <Text variant="caption1" color={systemColors.secondaryLabel}>
            {t('boardseshGrade.hero.everywhere')}
          </Text>
          <View style={styles.everywhereValue}>
            <Text
              emphasized
              variant="largeTitle"
              style={[
                styles.gradeValue,
                {
                  color: heroGrade.color,
                },
              ]}
            >
              {everywhereLabel}
            </Text>
            {seal}
          </View>
        </View>
      </View>
    );
  };
  return (
    <View style={styles.container}>
      {/* YOUR GRADE — above the hero, because it is the number the rest of the
          app is now actually showing you. The hero below still explains where
          the crowd's and the cross-board grades came from. */}
      <YourGradeBlock
        climbUuid={climbUuid}
        angle={angle}
        crowdLabel={correction?.crowd.label ?? null}
        boardSetsTheGrade={false}
        gradeFormat={gradeFormat}
        boardName={boardName}
      />
      {/* HERO — leads left→right with the cross-board correction. */}
      {resolveBoardseshGradeSection2()}

      {/* PAYOFF — softer/stiffer voice, in one line under the hero. Suppressed on
          the equal tier: the hero's "matches this board" note already says it, so
          a payoff row here would just repeat it. */}
      {correction && correction.direction !== 'equal' && (
        <View style={styles.payoffRow}>
          <View style={[styles.accentBar, { backgroundColor: brandColors.primary }]} />
          <Text variant="subheadline" style={styles.flexText}>
            {t(correction.direction === 'easier' ? 'boardseshGrade.payoff.softer' : 'boardseshGrade.payoff.stiffer', {
              amount,
            })}
          </Text>
        </View>
      )}

      {/* TRUST — the sample + (only a real) band on one line. A range collapses to
          a single-grade line when both bounds round to the same grade. */}
      {provisional ? (
        <Text variant="footnote" color={iosSystemColors.systemOrange}>
          {band.sameLabel
            ? t('boardseshGrade.trust.provisionalSingle', { count })
            : t('boardseshGrade.trust.provisionalRange', { low: band.low, high: band.high, count })}
        </Text>
      ) : (
        <View style={styles.trustRow}>
          <Icon name="check.small" size={14} color={iosSystemColors.systemGreen} />
          <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.flexText}>
            {band.sameLabel
              ? t('boardseshGrade.trust.confirmedSingle', { count })
              : t('boardseshGrade.trust.confirmedRange', { low: band.low, high: band.high, count })}
          </Text>
        </View>
      )}

      {/* DUMBBELL — crowd rings vs Boardsesh diamonds, one per angle. */}
      {dumbbellRows.length >= 1 && (
        <View style={styles.histogram}>
          <DumbbellByAngleChart
            rows={dumbbellRows}
            headlineGrade={view.gradeValue}
            gradeFormat={gradeFormat}
            boardName={boardName}
            accessibilityLabel={t('boardseshGrade.byAngle')}
          />
        </View>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    gap: spacing[3],
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
  flexText: {
    flex: 1,
  },
  centered: {
    textAlign: 'center',
  },
  gradeValue: {
    fontVariant: ['tabular-nums'],
  },
  // YOUR GRADE — the vertical ladder above the hero
  ladder: {
    gap: spacing[3],
  },
  ladderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing[2],
  },
  ladderGlyph: {
    // Fixed width so every rung's label starts on the same vertical line,
    // whatever glyph sits in front of it.
    width: 20,
    alignItems: 'center',
    paddingTop: 2,
  },
  ladderLabel: {
    flex: 1,
    // Without an explicit floor a flex child refuses to shrink below its
    // content, so a long localized label would push the grade off the row
    // instead of wrapping.
    minWidth: 0,
    gap: 1,
  },
  ladderGrade: {
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    textAlign: 'right',
    // Fits the widest label the 'both' format produces ("V5 / 6C").
    minWidth: 56,
  },
  // HERO — correction row
  correctionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[2],
  },
  correctionSide: {
    alignItems: 'center',
    gap: spacing[1],
  },
  correctionArrow: {
    alignItems: 'center',
    gap: spacing[1],
  },
  everywhereValue: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
  },
  // HERO — single-grade layouts (local-only / matches / no-crowd)
  singleHero: {
    alignItems: 'center',
    gap: spacing[1],
  },
  // HERO — setter-only
  setterHero: {
    gap: spacing[1],
  },
  // HERO — projected angle. Keeps the grade colour (colour is content) but sits
  // a size down from a measured grade and never carries the confirmed seal.
  // PAYOFF
  payoffRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing[2],
  },
  accentBar: {
    width: 2,
    alignSelf: 'stretch',
    borderRadius: 1,
  },
  // TRUST
  trustRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
  },
  histogram: {
    gap: spacing[2],
  },
  skeleton: {
    borderRadius: borderRadius.md,
  },
  skeletonBlock: {
    height: spacing[10],
  },
});
