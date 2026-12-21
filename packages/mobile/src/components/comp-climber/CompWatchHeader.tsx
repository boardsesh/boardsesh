import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { CompViewerModel } from '../../lib/comps/comp-viewer-types';
import { useCompTimeZone } from '../../lib/comps/comp-time-zone';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { Card } from '../Card';
import { CardActionRow, type CardAction } from '../CardActionRow';
import { ClimbListThumbnail } from '../ClimbListThumbnail';
import { Text } from '../Text';
import type { CompBoard } from '../comp-setup/use-comp-board';
import { CompLives } from '../comp-setup/CompLives';
import { entrantLabel, formatCompDay, formatCompTime, youLine } from './comp-climber-text';

/** Module-level so the thumbnail's memo can bail. */
const CLIMB_ART = { width: 160, height: 200 };

export type CompYouActions = {
  /** "I'm in": a category still takes entries and the climber has none in it. */
  join?: CardAction;
  /** Leave before the category starts. */
  leave?: CardAction;
  /** After End category: the climber's comp climbs are in their logbook. */
  logbook?: CardAction;
  /** Under Leave: until when it can be used. */
  leaveNote?: string;
  /** A failed Leave, in words. */
  error?: string | null;
};

type CompWatchHeaderProps = {
  model: CompViewerModel;
  board: CompBoard | null;
  you: CompYouActions;
};

function StageLine({ model }: { model: CompViewerModel }) {
  const { t, i18n } = useTranslation('comps');
  const { systemColors } = useTheme();
  const next = model.nextCategory;
  const timeZone = useCompTimeZone();
  const nextTime = next ? formatCompTime(next.startAt, i18n.language, timeZone) : null;
  const lines: string[] = [];
  switch (model.stage) {
    case 'upcoming': {
      const when = formatCompDay(model.focus?.startAt ?? model.startsAt, i18n.language, timeZone);
      lines.push(when ? t('climber.screen.upcoming', { when }) : t('climber.screen.noDate'));
      break;
    }
    case 'live':
      if (model.focus) {
        lines.push(t('climber.categoryLine', { name: model.focus.name, angle: model.focus.angle }));
      }
      break;
    case 'break':
      lines.push(t('climber.screen.break'));
      break;
    case 'between':
      if (model.focus) {
        lines.push(t('climber.screen.between', { category: model.focus.name }));
      }
      break;
    case 'finished':
      lines.push(t('climber.screen.finished'));
      break;
  }
  if (next && nextTime && model.stage !== 'upcoming') {
    lines.push(t('climber.screen.nextUp', { category: next.name, time: nextTime }));
  }
  return (
    <>
      {lines.map((line) => (
        <Text key={line} variant="subheadline" color={systemColors.secondaryLabel}>
          {line}
        </Text>
      ))}
    </>
  );
}

function YouCard({ model, you }: { model: CompViewerModel; you: CompYouActions }) {
  const { t } = useTranslation('comps');
  const { systemColors } = useTheme();
  const primary = you.logbook ?? you.join ?? you.leave;
  // Leave stays reachable beside "I'm in" or the logbook: an entrant in one
  // category can still join the next. With all three, "I'm in" is the one left out.
  const resolveSecondary = () => {
    if (you.leave && primary !== you.leave) {
      return you.leave;
    }
    return primary === you.logbook ? you.join : undefined;
  };
  const secondary = resolveSecondary();
  if (!model.you && !primary && !you.error) {
    return null;
  }
  return (
    <Card style={styles.card}>
      <View style={styles.cardBody} testID="comp-watch-you">
        {model.you ? (
          <>
            <Text variant="footnote" color={systemColors.secondaryLabel}>
              {t('climber.you.title')}
            </Text>
            <Text variant="body">{youLine(model.you, t)}</Text>
            {model.you.status.kind !== 'done' && model.you.status.kind !== 'no_show' ? (
              <CompLives lives={model.you.lives} size={12} />
            ) : null}
          </>
        ) : null}
        {you.join && !model.you ? (
          <Text variant="footnote" color={systemColors.secondaryLabel}>
            {t('climber.join.consent')}
          </Text>
        ) : null}
        {you.logbook ? <Text variant="headline">{t('climber.you.logbook')}</Text> : null}
        {you.leave && you.leaveNote && !you.error ? (
          <Text variant="footnote" color={systemColors.secondaryLabel}>
            {you.leaveNote}
          </Text>
        ) : null}
        {you.error ? (
          <Text variant="footnote" color={systemColors.error} accessibilityRole="alert">
            {you.error}
          </Text>
        ) : null}
        {primary ? <CardActionRow primary={primary} secondary={secondary} /> : null}
      </View>
    </Card>
  );
}

function ClimbPanel({ model, board }: { model: CompViewerModel; board: CompBoard | null }) {
  const { t } = useTranslation('comps');
  const { systemColors } = useTheme();
  const { climb, upNow, upNext } = model;
  if (!climb) {
    return null;
  }
  const heading = climb.gradeLabel
    ? t('climber.climbWithGrade', { position: climb.position, grade: climb.gradeLabel })
    : t('climber.climb', { position: climb.position });
  return (
    <View style={styles.climb} testID="comp-watch-climb">
      {/* The climb on the wall, with nothing drawn over it. */}
      {board && climb.frames ? (
        <ClimbListThumbnail
          climbUuid={climb.climbUuid}
          frames={climb.frames}
          boardName={board.boardName}
          layoutId={board.layoutId}
          sizeId={board.sizeId}
          setIds={board.setIds}
          mirrored={climb.mirrored}
          size={CLIMB_ART}
        />
      ) : (
        <View style={[styles.artPlaceholder, { backgroundColor: systemColors.tertiaryFill }]} />
      )}
      <View style={styles.climbText}>
        <Text variant="headline">{heading}</Text>
        <Text variant="subheadline" color={systemColors.secondaryLabel} numberOfLines={2}>
          {climb.climbName ?? t('climber.screen.climbGone')}
        </Text>
        {upNow ? (
          <View style={styles.upNow}>
            <Text variant="footnote" color={systemColors.secondaryLabel}>
              {t('climber.screen.upNow')}
            </Text>
            <Text variant="title3" numberOfLines={1}>
              {entrantLabel(upNow.entrant, t)}
            </Text>
            <CompLives lives={upNow.lives} size={12} />
            <Text variant="footnote" color={systemColors.secondaryLabel}>
              {t('climber.attempt', { count: upNow.attempt })}
            </Text>
          </View>
        ) : null}
        {upNext.map((name, index) => (
          <Text key={name.entrantUuid} variant="subheadline" numberOfLines={1}>
            {`${index === 0 ? t('climber.screen.next') : t('climber.screen.then')}: ${entrantLabel(name, t)}`}
          </Text>
        ))}
      </View>
    </View>
  );
}

/** The top of the Comp screen: the comp, the climber's own entry, and the climb on the wall. */
export const CompWatchHeader = memo(function CompWatchHeader({ model, board, you }: CompWatchHeaderProps) {
  const { t } = useTranslation('comps');
  const { systemColors } = useTheme();
  const call = model.call;
  return (
    <View style={styles.root}>
      <View style={styles.titleBlock}>
        <Text variant="title2" accessibilityRole="header">
          {model.compName}
        </Text>
        <Text variant="subheadline" color={systemColors.secondaryLabel}>
          {model.boardName}
        </Text>
        <StageLine model={model} />
      </View>
      {call ? (
        <View
          style={[styles.call, { backgroundColor: systemColors.secondaryBackground }]}
          accessibilityLiveRegion="polite"
        >
          <Text variant="headline">{t(`climber.call.${call.kind}`, { name: entrantLabel(call.entrant, t) })}</Text>
        </View>
      ) : null}
      <YouCard model={model} you={you} />
      <ClimbPanel model={model} board={board} />
    </View>
  );
});

const styles = StyleSheet.create({
  root: { paddingHorizontal: spacing[4], paddingTop: spacing[4], gap: spacing[4] },
  titleBlock: { gap: spacing[1] },
  call: { borderRadius: borderRadius.md, paddingHorizontal: spacing[4], paddingVertical: spacing[3] },
  card: { padding: 0 },
  cardBody: { padding: spacing[4], gap: spacing[2] },
  climb: { flexDirection: 'row', gap: spacing[4], alignItems: 'flex-start' },
  climbText: { flex: 1, minWidth: 0, gap: spacing[1] },
  upNow: { marginTop: spacing[2], gap: spacing[1] },
  artPlaceholder: { width: CLIMB_ART.width, height: CLIMB_ART.height, borderRadius: borderRadius.sm },
});
