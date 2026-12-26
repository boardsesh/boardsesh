import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { AccessibilityActionEvent } from 'react-native';
import { useArchive } from '../../lib/attempts/use-archive';
import type { useClimbMenu } from '../climb-actions/ClimbActionsMenu';
import { iconMap } from '../icon-map';
import type { PlayDrawerMenuRow } from '../play-drawer/play-drawer-menu-rows';
import type { LogbookGroupUnit } from '../you/logbook-list-rows';
import { canFileUnder, logProject, repeatsOf } from './log-project';
import { openAttempts } from './open-attempts';

type ClimbRowMenu = ReturnType<typeof useClimbMenu>;

const PLAIN = { destructive: false, dividerBefore: false } as const;
const NO_ROWS: readonly PlayDrawerMenuRow[] = [];

/**
 * The climb menu of a log, with what is about the log itself next to Log and Edit: the climber's own private
 * videos, and its likes and comments for anybody.
 */
export function useLogMenu(
  menu: ClimbRowMenu,
  ascent: LogbookGroupUnit,
  isOwn: boolean,
  onOpenSocial?: (ascent: LogbookGroupUnit) => void,
): ClimbRowMenu {
  const archive = useArchive();
  const { t } = useTranslation('video');
  const { t: you } = useTranslation('you');
  const { rows: climbRows, onAccessibilityAction: runClimbAction } = menu;
  // A row without a climb menu keeps its Attach videos in sight (LogEntry).
  const isOffered = climbRows.length > 0 && canFileUnder(ascent);
  const logRows = useMemo(() => {
    if (!isOffered) {
      return NO_ROWS;
    }
    const ofLog: PlayDrawerMenuRow[] = [];
    if (isOwn && archive !== null) {
      ofLog.push({
        ...PLAIN,
        id: 'attempts',
        label: repeatsOf(ascent) ? t('attempts.title') : t('attempts.add'),
        systemIcon: iconMap.video.ios,
        run: () => archive.current() && openAttempts(logProject(ascent), archive.owner),
      });
    }
    if (onOpenSocial) {
      ofLog.push({
        ...PLAIN,
        id: 'logSocial',
        label: you('mobile.logbook.viewOptions.social'),
        systemIcon: iconMap.comment.ios,
        run: () => onOpenSocial(ascent),
      });
    }
    return ofLog;
  }, [isOffered, isOwn, archive, ascent, onOpenSocial, t, you]);
  const rows = useMemo(() => {
    const at = climbRows.findLastIndex(({ id }) => id === 'tick' || id === 'editEntry') + 1 || climbRows.length;
    return [...climbRows.slice(0, at), ...logRows, ...climbRows.slice(at)];
  }, [climbRows, logRows]);
  const onSelectIndex = useCallback(
    (index: number) => {
      const row = rows[index];
      if (row && !row.disabled) {
        row.run();
      }
    },
    [rows],
  );
  const accessibilityActions = useMemo(
    () => rows.filter(({ disabled }) => !disabled).map(({ id, label }) => ({ name: id, label })),
    [rows],
  );
  const onAccessibilityAction = useCallback(
    (event: AccessibilityActionEvent) => {
      const ofLog = logRows.find(({ id }) => id === event.nativeEvent.actionName);
      if (ofLog) {
        ofLog.run();
      } else {
        runClimbAction(event);
      }
    },
    [logRows, runClimbAction],
  );
  return logRows.length > 0
    ? {
        rows,
        onSelectIndex,
        accessibilityActions,
        onAccessibilityAction,
        menuKey: [menu.menuKey, ...logRows.map(({ id }) => id)].join('|'),
      }
    : menu;
}
