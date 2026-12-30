import { PostHogMaskView } from 'posthog-react-native';
import { useIsFocused } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { isVideoCutAvailable } from '../../../modules/video-cut/src';
import { useStoreList } from '../../hooks/use-store-list';
import { readProject, type Attempt, type AttemptProject } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { isBoardCodeScannerAvailable } from '../../lib/board-code-scanner/camera-module';
import { hapticSelection } from '../../lib/haptics';
import { canDrawOnVideo } from '../../lib/video-edit/exporter';
import { eligibleSend } from '../../lib/video-post/send-batch';
import { playedFrom } from '../attempts/attempt-view';
import { AttemptStill } from '../attempts/AttemptStill';
import { LibraryCloudLine } from '../attempts/CloudLine';
import { FilmGate } from '../attempts/FilmGate';
import type { CloudProgress } from '../attempts/FromCloud';
import { ImportGate } from '../attempts/ImportGate';
import type { SessionVisit } from '../attempts/open-attempts';
import { useReviewSummary } from '../attempts/open-review';
import { RecordAttempts } from '../attempts/RecordAttempts';
import { useAttemptImport } from '../attempts/use-attempt-import';
import { useAttemptLog } from '../attempts/use-attempt-log';
import { useClimbAdd } from '../attempts/use-climb-add';
import { useClimbName, useFoundName } from '../attempts/use-climb-name';
import { useFilmSave } from '../attempts/use-film-save';
import { useFindVideos } from '../attempts/use-find-videos';
import { useMoveAttempts } from '../attempts/use-move-attempts';
import { useOneAtATime } from '../attempts/use-one-at-a-time';
import { useSessionCounts } from '../attempts/use-session-counts';
import { isPostGone, toPosts } from '../climb-videos/use-post-fates';
import type { CompareMenuAction } from '../video-compare/CompareTopBar';
import { useCompareTriesOn } from '../video-compare/use-compare-tries-on';
import { openOwnVideos, openVideo } from '../video-player/open-video';
import { attemptPages, fixedVideos } from '../video-player/own-videos';
import { useClimbVideoAccess } from '../video-post/use-climb-video-access';
import { usePostingSheet } from '../video-post/use-posting-sheet';
import { AttemptGrade } from './AttemptGrade';
import { CloudVideoRow, type RowOfVideo } from './CloudVideoRow';
import { useFiledCount } from './FiledForYouRow';
import { ImportStatusLines } from './ImportStatusLines';
import { EVERYTHING, startingFilter, type LibraryFilter } from './library-filter';
import { LibraryMessages } from './LibraryMessages';
import { importToSort, openFiled, openSorting } from './open-sorting';
import { postSelectedSends } from './post-selected-sends';
import type { PostedElsewhere } from './PostedElsewhereRow';
import { PostingRow } from './PostingRow';
import { leftOut, selectionNote, sendsToPost } from './selection-actions';
import { attemptOf, videoDays } from './sorted-videos';
import { useCompareSelected } from './use-compare-selected';
import { useEndReached } from './use-end-reached';
import { useLibrary } from './use-library';
import { usePostedElsewhere } from './use-posted-elsewhere';
import { useSelection } from './use-selection';
import { useSelectionMenu } from './use-selection-menu';
import type { SortedVideo } from './your-video';
import { LibraryGround } from './YourVideosFrame';
import { YourVideosView } from './YourVideosView';

export type YourVideosProps = {
  archive: Archive;
  /** One climb, and the log they came from if there was one. */
  project: AttemptProject | null;
  /**
   * One session, on whichever climbs. Without a climb and a session it is every video there is, so whoever opens the
   * page has to say which of them it is.
   */
  session: SessionVisit | null;
  onClose: () => void;
};

const NO_CLIPS: readonly Attempt[] = [];
const NOT_YET: readonly PostedElsewhere[] = [];
const isOnBoardsesh = ({ postId }: Attempt) => postId !== null && !isPostGone(postId);
const climbOf = (clip: Attempt) => JSON.stringify([clip.boardName, clip.climbUuid]);
const gradeOf = (video: SortedVideo) => {
  const clip = attemptOf(video);
  return clip ? <AttemptGrade project={clip} /> : null;
};

/** The one place for a climber's own private videos: of one climb, of one session, or all of them. */
export function YourVideos({ archive, project, session: visit, onClose }: YourVideosProps) {
  const { t, i18n } = useTranslation('video');
  const nameOf = useClimbName();
  const [filter, setFilter] = useState(() => startingFilter(project));
  const session = visit?.session;
  const library = useLibrary(archive, project, filter, session);
  const climbName = useFoundName(project, library.clips);
  const [cloud, setCloud] = useState<CloudProgress | null>(null);
  const [isFilming, setFilming] = useState(false);
  const { run, begin, working, busy, problem, setProblem, notice, setNotice } = useOneAtATime(archive);
  const everyToSort = useReviewSummary(project || session ? null : archive).count;
  // Only its own: a session never sends them to what is left over from another one.
  const toSort = useSessionCounts(session ? archive : null, session)?.waiting ?? everyToSort;
  const filed = useFiledCount(project || session ? null : archive);
  const lost = useFindVideos(archive);

  const postedIds = useStoreList(toPosts, () => library.clips.filter(isOnBoardsesh).map(({ id }) => id));
  const { show } = filter;
  const { days, clips } = useMemo(() => {
    const posted = new Set(postedIds);
    // The library still has the post of one that was taken down.
    const shown = show === 'posted' ? library.clips.filter(({ id }) => posted.has(id)) : library.clips;
    return { clips: shown, days: videoDays(shown, posted, i18n.language, t('bulk.unknown')) };
  }, [library.clips, postedIds, show, i18n.language, t]);
  const { hasMore } = library;
  const { isStuck, onEndReached, showMore } = useEndReached(filter, library, clips.length);
  const elsewhere = usePostedElsewhere(project, filter, library.clips);

  const selection = useSelection({ archive, clips, filter, working });
  const { selected, isBack, start, stop, empty, toggle } = selection;
  const chosen = selected ?? NO_CLIPS;
  const move = useMoveAttempts({
    archive,
    run,
    busy,
    onMoved: (words) => {
      stop();
      setNotice(words);
    },
  });
  const films = useFilmSave(archive, { isAway: isFilming || move.isOpen, working, setNotice });
  const onFilter = useCallback(
    (wanted: LibraryFilter) => {
      empty();
      setFilter(wanted);
    },
    [empty],
  );

  // Whatever came in is on the screen: at any angle and with any result.
  const onSaved = ({ everyLog }: { everyLog: boolean }) => {
    stop();
    setFilter(({ isThisLog }) => ({ ...EVERYTHING, isThisLog: isThisLog && !everyLog }));
  };
  const { gate, pick } = useAttemptImport({ archive, project, run, setProblem, setNotice, onSaved });
  const climbAdd = useClimbAdd({ archive, project, gate, run, setProblem, setNotice, fallback: pick, onSaved });
  const importLabel = climbAdd.isOn ? t('attempts.addToClimb') : t('attempts.import');
  const bringIn = () => {
    if (!project) {
      return importToSort(archive, session);
    }
    return climbAdd.isOn ? climbAdd.add() : pick();
  };

  /** This one, and then the others. The list stays under the player, so its ⋯ only has to close for it. */
  const listed = useRef(clips);
  listed.current = clips;
  const watch = useCallback(
    (id: string) => {
      const clip = listed.current.find((candidate) => candidate.id === id);
      // A second quick tap comes while the player is on its way.
      if (clip && !working.current && isBack.current && archive.current()) {
        const pages = attemptPages(playedFrom(clip, listed.current), null);
        openOwnVideos({ own: fixedVideos(archive.owner, pages), source: 'your_videos' });
      }
    },
    [archive, working, isBack],
  );
  const watchPosted = useCallback(
    ({ video }: PostedElsewhere) => {
      if (project && isBack.current) {
        hapticSelection();
        const { boardName, climbUuid } = project;
        const videos = elsewhere.shown.map((posted) => posted.video);
        const from = { kind: 'climb', boardName, uuid: climbUuid, name: climbName } as const;
        openVideo({ video, list: { videos, from }, source: 'your_videos' });
      }
    },
    [project, climbName, elsewhere, isBack],
  );
  const stillOf = useCallback(
    (video: SortedVideo) => {
      const clip = attemptOf(video);
      return clip ? <AttemptStill archive={archive} attempt={clip} style={styles.still} /> : null;
    },
    [archive],
  );
  const rowOf = useCallback((row: RowOfVideo) => <CloudVideoRow archive={archive} {...row} />, [archive]);

  /** The climb of all that is selected. Without the log of any of them, which may not be the log of the others. */
  const selectedOn = useMemo((): AttemptProject | null => {
    if (project || chosen.length === 0 || chosen.some((clip) => climbOf(clip) !== climbOf(chosen[0]))) {
      return project;
    }
    return { ...readProject(chosen[0]), tickUuid: null, sessionId: null };
  }, [project, chosen]);
  const log = useAttemptLog({ archive, project: selectedOn, selected: chosen, run, busy, problem, onDone: stop });
  const { canWatch, canPost } = useClimbVideoAccess();
  const compare = useCompareSelected({ archive, run, begin, done: stop, canWatch });
  const canCompare = useCompareTriesOn();
  const menu = useSelectionMenu({
    archive,
    selected: chosen,
    facts: {
      canCompare: !!canCompare,
      canDraw: canDrawOnVideo(),
      isSyncing: !!archive.sync?.enabled,
      isPosted: isOnBoardsesh,
    },
    run,
    begin,
    tell: setCloud,
    done: stop,
    compare,
    onChangeLog: log.open,
    onChangeClimb: () => move.start(chosen),
  });
  const mayPost = canWatch && canPost && isVideoCutAvailable();
  const { sends, alternateIds, isNewestOnly } = sendsToPost(chosen, (clip) => mayPost && eligibleSend(clip));
  const note = selectionNote(t, leftOut(chosen, isOnBoardsesh), isNewestOnly);

  const postingSheet = usePostingSheet();
  const isSelecting = selected !== null;
  const isMoving = move.isOpen;
  const isFocused = useIsFocused();
  useEffect(() => {
    if (!isFocused || !(busy || isSelecting) || isFilming || isMoving) {
      return undefined;
    }
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (working.current) {
        cloud?.stop();
      } else {
        stop();
      }
      return true;
    });
    return () => back.remove();
  }, [isFocused, busy, isSelecting, isFilming, isMoving, working, cloud, stop]);

  const film = () => {
    setProblem(undefined);
    setFilter(({ isThisLog }) => ({ ...EVERYTHING, isThisLog }));
    setFilming(true);
  };
  const add: CompareMenuAction[] = [
    ...(project && isBoardCodeScannerAvailable()
      ? [{ label: t('attempts.record'), systemIcon: 'video', onSelect: film }]
      : []),
    { label: importLabel, systemIcon: 'photo.on.rectangle', onSelect: bringIn },
    ...(lost.count > 0 && lost.action
      ? [{ label: lost.action, systemIcon: 'magnifyingglass', dividerBefore: true, onSelect: lost.find }]
      : []),
  ];
  const resolveRest = () => {
    if (library.hasFailed) {
      return 'failed';
    }
    if (isStuck) {
      return 'more';
    }
    return library.isLoading ? 'loading' : 'all';
  };

  if (gate.step) {
    return <ImportGate gate={gate} step={gate.step} />;
  }
  if (films.isAsking) {
    return <FilmGate onAnswer={films.answer} />;
  }
  if (move.page) {
    return move.page;
  }
  if (isFilming && project) {
    return (
      <LibraryGround hasBottomInset>
        <RecordAttempts project={project} archive={archive} onClose={() => setFilming(false)} />
      </LibraryGround>
    );
  }
  return (
    <PostHogMaskView style={styles.fill}>
      <YourVideosView
        climb={
          project && {
            name: nameOf(climbName),
            grade: <AttemptGrade project={project} />,
          }
        }
        session={visit && (visit.title || t('bulk.session'))}
        // The ones of this climb while there are any, and then what the page showed before.
        toSort={climbAdd.waiting || toSort}
        onSort={climbAdd.waiting ? climbAdd.openWaiting : () => openSorting(archive, session)}
        filed={filed}
        onFiled={() => openFiled(archive)}
        footer={<ImportStatusLines lines={climbAdd.status} />}
        posting={<PostingRow onOpen={selected || busy ? null : postingSheet.open} />}
        cloudLine={<LibraryCloudLine archive={archive} query={library.query} loaded={clips} />}
        days={days}
        rowOf={rowOf}
        // Under everything that is on this phone, so not before all of it is there.
        postedElsewhere={hasMore ? NOT_YET : elsewhere.shown}
        onOpenPosted={watchPosted}
        extent={library.extent}
        filter={filter}
        hasLog={!!project?.tickUuid}
        isAnyOnClimb={library.extent.count > 0 || elsewhere.isAny}
        onFilter={onFilter}
        selected={selection.ids}
        selection={selected && { number: selected.length, posts: sends.length, note, menu }}
        onPost={() => postSelectedSends(archive, sends, alternateIds)}
        add={add}
        isBusy={busy}
        rest={resolveRest()}
        onEndReached={onEndReached}
        onShowMore={showMore}
        onRetry={library.reload}
        onImport={bringIn}
        importLabel={importLabel}
        messages={
          <LibraryMessages
            problem={problem}
            notice={notice ?? lost.notice}
            cloud={cloud}
            getting={compare.getting}
            isBusy={busy || lost.busy}
          />
        }
        stillOf={stillOf}
        gradeOf={gradeOf}
        onOpen={watch}
        onSelect={toggle}
        onStartSelecting={start}
        onStopSelecting={stop}
        onClose={onClose}
      />
      {log.sheet}
      {compare.sheet}
      {postingSheet.sheet}
    </PostHogMaskView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  still: { width: 44, height: 56 },
});
