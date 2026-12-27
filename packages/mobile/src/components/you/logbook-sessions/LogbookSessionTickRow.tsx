import { LogEntry } from '../../attempts/AttemptEntry';
import { useLogMenu } from '../../attempts/use-log-menu';
// A climb inside a Logbook session card, drawn the way the Session tab lists a
// tick during a session (SessionHistoryRowView: status disc, board thumbnail,
// name and grade). What it does stays the Logbook's: tap plays the climb from
// this logbook, long-press opens the climb menu, the owner swipes to edit or
// delete (LogbookSwipeShell). The detail line carries the tries, the note and,
// when the climber turned it on, the time. Likes and comments are the line under
// it, so a long note never cuts them. No crew name: one climber's logbook.

import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import { logbookNoteIsVisible } from '@boardsesh/logbook';
import { getLayoutDisplayName, parseTickTime } from '@boardsesh/profile-stats';
import { memo, useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { StyleProp, ViewStyle } from 'react-native';
import { useBoardseshGradesActive } from '../../../hooks/use-display-grade';
import { useGradeFormat } from '../../../hooks/use-grade-format';
import { climbLaterTargetOfTick } from '../../../lib/climb-later/climb-later-target';
import { renderBoardToPlaylistConfig } from '../../../lib/playlists/board-details-for-playlist';
import { useTheme } from '../../../providers/theme-provider';
import { tickToClimb } from '../../../lib/tick-to-climb';
import type { ClimbActionsTarget } from '../../../providers/drawer-host-provider';
import { useClimbMenu } from '../../climb-actions/ClimbActionsMenu';
import { useRowBookmark } from '../../climb-later/ClimbLaterBookmark';
import { RowWithBookmark, rowBodyBeforeBookmark } from '../../climb-later/ClimbLaterBookmarkView';
import { LogVideoThumb } from '../../climb-videos/LogVideoThumb';
import type { LogPictures } from '../../climb-videos/use-log-videos';
import type { PlayLogbookRow } from '../../climb-videos/use-play-logbook';
import { useRowSocial } from '../../climb-videos/use-row-social';
import { useRowVideos } from '../../climb-videos/use-row-videos';
import { ClimbListItemContent } from '../../ClimbListItemContent';
import { SessionHistoryRowView } from '../../session/SessionHistoryRowView';
import { logbookAttemptsText } from '../logbook-attempts-label';
import { LogbookSwipeShell } from '../LogbookSwipeShell';
import { resolveLogbookTickGrade } from '../logbook-tick-grade';
import { LOGBOOK_TICK_ROW_LEAVES, LogbookTickGradeProvider } from './logbook-tick-row-leaves';

export type LogbookSessionTickRowProps = {
  ascent: AscentFeedItem;
  /** Summed tries of a "Combine repeats" row. */
  groupTries?: number;
  /** View options: the time of each climb (off by default; the header has the range). */
  showTime: boolean;
  onActivate: (ascent: AscentFeedItem) => void;
  onOpenActions?: (ascent: AscentFeedItem) => ClimbActionsTarget | null | undefined;
  onEdit?: (ascent: AscentFeedItem, method: 'swipe' | 'a11y') => void;
  onDeleteRequest?: (ascent: AscentFeedItem, method: 'swipe' | 'a11y') => void;
  /** Another climber's logbook: each climb can be saved for later. */
  canSaveForLater?: boolean;
  /** Whose logbook it is. Nobody gets a bookmark on their own, whatever `canSaveForLater` says. */
  climberId?: string;
  /** Which videos the rows show. The list decides it once for all of them. */
  pictures?: LogPictures;
  /** Their own logbook: plays the videos of a row, and then those of the next. */
  onPlayVideos?: PlayLogbookRow;
  /** View options: how many likes and comments the log has. */
  showSocial?: boolean;
  /** Opens the likes and comments of the log. For the row's menu. */
  onOpenSocial?: (ascent: AscentFeedItem) => void;
};

export const LogbookSessionTickRow = memo(function LogbookSessionTickRow({
  ascent,
  groupTries,
  showTime,
  onActivate,
  onOpenActions,
  onEdit,
  onDeleteRequest,
  canSaveForLater = false,
  climberId,
  pictures = 'off',
  onPlayVideos,
  showSocial = false,
  onOpenSocial,
}: LogbookSessionTickRowProps) {
  const { t, i18n } = useTranslation('you');
  const { formatGrade, formatGradeByDifficultyId } = useGradeFormat();
  const boardseshActive = useBoardseshGradesActive();
  const menuTarget = useMemo(() => onOpenActions?.(ascent) ?? null, [onOpenActions, ascent]);
  const menu = useLogMenu(useClimbMenu(menuTarget), ascent, !!onEdit, onOpenSocial);
  const { systemColors } = useTheme();
  const rowVideos = useRowVideos(ascent, { isOwn: !!onEdit, pictures, climberId, playOwn: onPlayVideos });
  const social = useRowSocial(ascent, showSocial);
  const picture = useMemo(
    () =>
      rowVideos ? (
        <LogVideoThumb
          videos={rowVideos.videos}
          edgeColor={systemColors.secondaryBackground}
          onOpen={rowVideos.open}
          label={rowVideos.button}
        />
      ) : null,
    [rowVideos, systemColors.secondaryBackground],
  );
  const saveTarget = useMemo(() => climbLaterTargetOfTick(ascent), [ascent]);
  const bookmark = useRowBookmark({
    target: saveTarget,
    source: 'logbook',
    climbName: ascent.climbName,
    climberId,
    isOffered: canSaveForLater,
    hasMenu: menuTarget !== null,
  });
  // The climb row shows the climber's grade, else the crowd's.
  const climb = useMemo(
    () => tickToClimb({ ...ascent, difficultyName: ascent.difficultyName ?? ascent.consensusDifficultyName }),
    [ascent],
  );
  // The layout-default fallback memoises internally, so this is O(1) per row.
  const boardConfig = renderBoardToPlaylistConfig(ascent.boardType, ascent.layoutId, ascent.renderBoard);
  const attempts = logbookAttemptsText(ascent.status, ascent.attemptCount, groupTries, t);
  const timeLabel = useMemo(
    () =>
      parseTickTime(ascent.climbedAt)
        .toDate()
        .toLocaleTimeString(i18n.language, { hour: 'numeric', minute: '2-digit' }),
    [ascent.climbedAt, i18n.language],
  );
  const notePreview = logbookNoteIsVisible(ascent.comment) ? ascent.comment.trim().replace(/\s+/g, ' ') : null;
  const detailParts = [attempts.label, showTime ? timeLabel : null, notePreview].filter(
    (part): part is string => !!part,
  );
  const angleLabel = `${ascent.angle}°`;
  const boardAngleLabel = `${getLayoutDisplayName(ascent.boardType, ascent.layoutId, ascent.boardDisplayName)} · ${angleLabel}`;
  const namedSpray = ascent.boardType === 'spray' && ascent.layoutId != null && ascent.boardDisplayName?.trim();
  const climbDetailParts = [namedSpray ? boardAngleLabel : angleLabel, ...detailParts];
  // The grade this ascent carries, as the flat Logbook row shows it. The climb
  // row's leaves draw it, never the live stats or the viewer's own grade.
  const { gradeLabel, gradeColor, consensusGradeLabel } = resolveLogbookTickGrade(ascent, boardseshActive, {
    formatGrade,
    formatGradeByDifficultyId,
  });
  const tickGrade = useMemo(
    () => ({ gradeLabel, gradeColor, consensusGradeLabel, picture }),
    [gradeLabel, gradeColor, consensusGradeLabel, picture],
  );

  const resolveStatusA11y = () => {
    if (ascent.status === 'flash') {
      return t('mobile.logbook.row.a11yFlashed');
    }
    if (ascent.status === 'send') {
      return t('mobile.logbook.row.a11ySent');
    }
    return t('mobile.logbook.row.project');
  };
  const accessibilityLabel = [
    `${resolveStatusA11y()} ${ascent.climbName}`,
    gradeLabel,
    attempts.triesSpoken,
    notePreview ? `${t('mobile.logbook.row.a11yHasNote')}: ${notePreview}` : null,
    ascent.isMirror ? t('mobile.logbook.row.a11yMirrored') : null,
    social,
    boardAngleLabel,
    timeLabel,
  ]
    .filter(Boolean)
    .join(', ');

  const shell = (children: ReactNode, style: StyleProp<ViewStyle>) => (
    <LogbookSwipeShell
      ascent={ascent}
      menu={menu}
      onActivate={onActivate}
      onEdit={onEdit}
      onDeleteRequest={onDeleteRequest}
      actionable={!!ascent.frames && !!boardConfig}
      accessibilityLabel={accessibilityLabel}
      rowVideos={rowVideos}
      rowStyle={style}
    >
      {children}
    </LogbookSwipeShell>
  );
  const shellWithBookmark = (children: ReactNode, style: StyleProp<ViewStyle>) => (
    <RowWithBookmark bookmark={bookmark}>{shell(children, [style, rowBodyBeforeBookmark])}</RowWithBookmark>
  );

  return (
    <>
      <SessionHistoryRowView
        status={ascent.status}
        wrap={bookmark ? shellWithBookmark : shell}
        fallback={{
          title: ascent.climbName,
          subtitle: [boardAngleLabel, ...detailParts].join(' · '),
          social,
          gradeLabel,
          gradeColor,
          picture,
        }}
        climbContent={
          climb && boardConfig ? (
            <LogbookTickGradeProvider value={tickGrade}>
              <ClimbListItemContent
                climb={climb}
                boardName={boardConfig.boardName}
                layoutId={boardConfig.layoutId}
                sizeId={boardConfig.sizeId}
                setIds={boardConfig.setIds.join(',')}
                angle={ascent.angle}
                subtitleDetailParts={climbDetailParts}
                subtitleWhole={social}
                showAscentStatus={false}
                leaves={LOGBOOK_TICK_ROW_LEAVES}
              />
            </LogbookTickGradeProvider>
          ) : undefined
        }
      />
      {onEdit && menu.rows.length === 0 ? <LogEntry ascent={ascent} /> : null}
    </>
  );
});
