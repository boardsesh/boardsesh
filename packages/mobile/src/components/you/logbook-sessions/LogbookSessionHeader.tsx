// Container for a session's pinned row: turns the shared builder's header into
// the words and colours LogbookSessionHeaderView draws, and wires the tap and
// your own session's long-press menu. Memo'd; the list passes stable props.

import { memo, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useGradeFormat } from '../../../hooks/use-grade-format';
import { useToday } from '../../../hooks/use-today';
import { gradeBadgeColor } from '../profile-chart-colors';
import { useElapsedClock } from '../../live-sessions/use-elapsed-clock';
import {
  importedBrand,
  liveMinutes,
  sessionDateLabel,
  sessionDuration,
  sessionFilterCaption,
  sessionLeadingLabel,
  sessionTimeRange,
  type LogbookParent,
} from './logbook-session-labels';
import { LogbookSessionHeaderView } from './LogbookSessionHeaderView';
import { isRunningHere, type LogbookSessionActions } from './use-logbook-session-actions';

/** From this text size the time range drops and the trailing group takes its own line. */
export const LOGBOOK_SESSION_HEADER_STACK_FONT_SCALE = 1.3;

export type LogbookSessionHeaderProps = {
  parent: LogbookParent;
  /** The one provider every loaded tick of a day group came from: "Imported from Kilter". */
  importedFrom: string | null;
  pinned: boolean;
  viewerIsOwner: boolean;
  fontScale: number;
  /** View option: time range and top grade. */
  showDetails: boolean;
  actions: LogbookSessionActions;
};

export const LogbookSessionHeader = memo(function LogbookSessionHeader({
  parent,
  importedFrom,
  pinned,
  viewerIsOwner,
  fontScale,
  showDetails,
  actions,
}: LogbookSessionHeaderProps) {
  const { t, i18n } = useTranslation('you');
  const { formatGrade } = useGradeFormat();
  const today = useToday().getTime();
  const locale = i18n.language;
  const stacked = fontScale >= LOGBOOK_SESSION_HEADER_STACK_FONT_SCALE;

  // Another climber's live session reads as an ordinary one: no pill (§2.4).
  const isLive = viewerIsOwner && !!parent.summary?.isLive;
  // "Now" only for the session running on this phone, the one a tap opens.
  const runningHere = isLive && isRunningHere(parent, actions.runningSessionId);
  // The pill counts from the first tick to now, re-read as each minute turns.
  const liveNow = useElapsedClock(isLive, isLive ? String(parent.startMs) : '');
  const dateLabel = sessionDateLabel(parent.startMs, today, locale, t);
  const leading = sessionLeadingLabel(parent, runningHere, dateLabel, t);
  const leadingIsName = !runningHere && leading !== dateLabel;

  const resolveSecondary = (): string | null => {
    if (parent.kind === 'day') {
      const brand = importedBrand(importedFrom, viewerIsOwner);
      return brand ? t('mobile.logbook.session.importedFrom', { brand }) : null;
    }
    if (isLive || stacked) {
      return null;
    }
    if (leadingIsName) {
      return dateLabel;
    }
    return showDetails && parent.endMs != null ? sessionTimeRange(parent.startMs, parent.endMs, locale) : null;
  };
  const secondary = resolveSecondary();

  const duration = isLive ? sessionDuration(liveMinutes(parent.startMs, liveNow), t) : null;
  const resolveLiveLabel = (): string | null => {
    if (!isLive) {
      return null;
    }
    return duration ? t('mobile.logbook.session.liveFor', { duration }) : t('mobile.logbook.session.live');
  };
  const liveLabel = resolveLiveLabel();

  const rawGrade = showDetails ? (parent.stats?.topDifficultyName ?? null) : null;
  const gradeLabel = rawGrade ? (formatGrade(rawGrade) ?? rawGrade) : null;
  const caption = sessionFilterCaption(parent, t);

  const accessibilityLabel = [
    leading,
    leadingIsName ? dateLabel : null,
    secondary && secondary !== dateLabel ? secondary : null,
    liveLabel,
    caption,
    gradeLabel ? t('mobile.logbook.session.a11yTopGrade', { grade: gradeLabel }) : null,
  ]
    .filter((part): part is string => !!part)
    .join(', ');

  const { open, selectMenuAction, menuActionsFor } = actions;
  const handlePress = useCallback(() => open(parent, 'header'), [open, parent]);
  const handleMenu = useCallback((index: number) => selectMenuAction(parent, index), [selectMenuAction, parent]);
  const menuActions = menuActionsFor(parent);
  const hasMenu = parent.openable && menuActions.length > 0;

  return (
    <LogbookSessionHeaderView
      leading={leading}
      leadingIsName={leadingIsName}
      secondary={secondary}
      caption={caption}
      gradeLabel={gradeLabel}
      gradeColor={gradeBadgeColor(rawGrade)}
      liveLabel={liveLabel}
      openable={parent.openable}
      pinned={pinned}
      stacked={stacked}
      accessibilityLabel={accessibilityLabel}
      onPress={parent.openable ? handlePress : undefined}
      menuActions={hasMenu ? menuActions : undefined}
      onSelectMenuAction={hasMenu ? handleMenu : undefined}
      menuKey={hasMenu ? `logbook-session-${parent.parentKey}` : undefined}
    />
  );
});
