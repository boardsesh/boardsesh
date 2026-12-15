// Container for a session's pinned row: turns the shared builder's header into
// the words and colours LogbookSessionHeaderView draws, and wires the tap and
// your own session's long-press menu. Memo'd; the list passes stable props.

import { memo, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useGradeFormat } from '../../../hooks/use-grade-format';
import { useToday } from '../../../hooks/use-today';
import { gradeBadgeColor } from '../profile-chart-colors';
import {
  importedBrand,
  sessionDateLabel,
  sessionDuration,
  sessionFilterCaption,
  sessionLeadingLabel,
  sessionMinutes,
  sessionTimeRange,
  type LogbookParent,
} from './logbook-session-labels';
import { LogbookSessionHeaderView } from './LogbookSessionHeaderView';
import type { LogbookSessionActions } from './use-logbook-session-actions';

/** From this text size the time range drops and the trailing group takes its own line. */
export const LOGBOOK_SESSION_HEADER_STACK_FONT_SCALE = 1.3;

export type LogbookSessionHeaderProps = {
  parent: LogbookParent;
  /** Board types of the group's loaded ticks: a day group's "Imported from Kilter". */
  boardTypes: ReadonlySet<string>;
  pinned: boolean;
  viewerIsOwner: boolean;
  fontScale: number;
  /** View option: time range and top grade. */
  showDetails: boolean;
  actions: LogbookSessionActions;
};

export const LogbookSessionHeader = memo(function LogbookSessionHeader({
  parent,
  boardTypes,
  pinned,
  viewerIsOwner,
  fontScale,
  showDetails,
  actions,
}: LogbookSessionHeaderProps) {
  const { t, i18n } = useTranslation('you');
  const { formatGrade } = useGradeFormat();
  const now = useToday().getTime();
  const locale = i18n.language;
  const stacked = fontScale >= LOGBOOK_SESSION_HEADER_STACK_FONT_SCALE;

  // Another climber's live session reads as an ordinary one: no pill (§2.4).
  const isLive = viewerIsOwner && !!parent.summary?.isLive;
  const dateLabel = sessionDateLabel(parent.startMs, now, locale, t);
  const leading = sessionLeadingLabel(parent, isLive, dateLabel, t);
  const leadingIsName = !isLive && leading !== dateLabel;

  const resolveSecondary = (): string | null => {
    if (parent.kind === 'day') {
      const brand = importedBrand(boardTypes, viewerIsOwner);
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

  const duration = isLive ? sessionDuration(sessionMinutes(parent), t) : null;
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

  const { open, selectMenuAction, menuActions } = actions;
  const handlePress = useCallback(() => open(parent, 'header'), [open, parent]);
  const handleMenu = useCallback((index: number) => selectMenuAction(parent, index), [selectMenuAction, parent]);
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
