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

/** The climb menu of the climber's own log, with a way to its private videos next to Edit. */
export function useLogMenu(menu: ClimbRowMenu, ascent: LogbookGroupUnit, isOwn: boolean): ClimbRowMenu {
  const archive = useArchive();
  const { t } = useTranslation('video');
  const { rows: climbRows, onAccessibilityAction: runClimbAction } = menu;
  // A row without a climb menu keeps its Attach videos in sight (LogEntry).
  const isOffered = isOwn && archive !== null && climbRows.length > 0 && canFileUnder(ascent);
  const rows = useMemo(() => {
    if (!isOffered) {
      return climbRows;
    }
    const videos: PlayDrawerMenuRow = {
      id: 'attempts',
      label: repeatsOf(ascent) ? t('attempts.title') : t('attempts.add'),
      systemIcon: iconMap.video.ios,
      destructive: false,
      dividerBefore: false,
      run: () => archive.current() && openAttempts(logProject(ascent), archive.owner),
    };
    const at = climbRows.findIndex(({ id }) => id === 'editEntry') + 1 || climbRows.length;
    return [...climbRows.slice(0, at), videos, ...climbRows.slice(at)];
  }, [isOffered, climbRows, archive, ascent, t]);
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
      if (event.nativeEvent.actionName === 'attempts') {
        rows.find(({ id }) => id === 'attempts')?.run();
      } else {
        runClimbAction(event);
      }
    },
    [rows, runClimbAction],
  );
  return isOffered
    ? { rows, onSelectIndex, accessibilityActions, onAccessibilityAction, menuKey: `${menu.menuKey}|attempts` }
    : menu;
}
