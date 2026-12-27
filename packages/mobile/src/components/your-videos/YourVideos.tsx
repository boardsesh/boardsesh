import { PostHogMaskView } from 'posthog-react-native';
import { useIsFocused } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { isVideoCutAvailable } from '../../../modules/video-cut/src';
import { useStoreList } from '../../hooks/use-store-list';
import { moveAttempts } from '../../lib/attempts/move-attempts';
import { projectKey } from '../../lib/attempts/review-groups';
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
import { MoveAttempts } from '../attempts/MoveAttempts';
import { openReview, useReviewSummary } from '../attempts/open-review';
import { RecordAttempts } from '../attempts/RecordAttempts';
import { useAttemptImport } from '../attempts/use-attempt-import';
import { useAttemptLog } from '../attempts/use-attempt-log';
import { useClimbName, useFoundName } from '../attempts/use-climb-name';
import { useFilmSave } from '../attempts/use-film-save';
import { useFindVideos } from '../attempts/use-find-videos';
import { useOneAtATime } from '../attempts/use-one-at-a-time';
import { isPostGone, toPosts } from '../climb-videos/use-post-fates';
import type { CompareMenuAction } from '../video-compare/CompareTopBar';
import { useCompareTriesOn } from '../video-compare/use-compare-tries-on';
import { openOwnVideos, openVideo } from '../video-player/open-video';
import { attemptPages, fixedVideos } from '../video-player/own-videos';
import { useClimbVideoAccess } from '../video-post/use-climb-video-access';
import { usePostingSheet } from '../video-post/use-posting-sheet';
import { AttemptGrade } from './AttemptGrade';
import { CloudVideoRow, type RowOfVideo } from './CloudVideoRow';
import { EVERYTHING, startingFilter, type LibraryFilter } from './library-filter';
import { LibraryMessages } from './LibraryMessages';
import { openSorting } from './open-sorting';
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
  /** One climb, and the log they came from if there was one. Null for every video there is. */
  project: AttemptProject | null;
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

/** The one place for a climber's own private videos: of one climb, or all of them. */
export function YourVideos({ archive, project, onClose }: YourVideosProps) {
  const { t, i18n } = useTranslation('video');
  const nameOf = useClimbName();
  const [filter, setFilter] = useState(() => startingFilter(project));
  const library = useLibrary(archive, project, filter);
  const climbName = useFoundName(project, library.clips);
  const [moving, setMoving] = useState<Attempt[]>();
  const [cloud, setCloud] = useState<CloudProgress | null>(null);
  const [isFilming, setFilming] = useState(false);
  const { run, begin, working, busy, problem, setProblem, notice, setNotice } = useOneAtATime(archive);
  const films = useFilmSave(archive, { isAway: isFilming || moving !== undefined, working, setNotice });
  const toSort = useReviewSummary(project ? null : archive);
  const lost = useFindVideos(archive);

  const postedIds = useStoreList(toPosts, () => library.clips.filter(isOnBoardsesh).map(({ id }) => id));
  const { show } = filter;
  const { days, clips } = useMemo(() => {
    const posted = new Set(postedIds);
    // The library still has the post of one that was taken down.
    const shown = show === 'posted' ? library.clips.filter(({ id }) => posted.has(id)) : library.clips;
    return { clips: shown, days: videoDays(shown, posted, i18n.language) };
  }, [library.clips, postedIds, show, i18n.language]);
  const { hasMore } = library;
  const { isStuck, onEndReached, showMore } = useEndReached(filter, library, clips.length);
  const elsewhere = usePostedElsewhere(project, filter, library.clips);

  const selection = useSelection({ archive, clips, filter, working });
  const { selected, isBack, start, stop, empty, toggle } = selection;
  const chosen = selected ?? NO_CLIPS;
  const onFilter = useCallback(
    (wanted: LibraryFilter) => {
      empty();
      setFilter(wanted);
    },
    [empty],
  );

  const { gate, pick } = useAttemptImport({
    archive,
    project,
    run,
    setProblem,
    setNotice,
    // Whatever came in is on the screen: at any angle and with any result.
    onSaved: ({ everyLog }) => {
      stop();
      setFilter(({ isThisLog }) => ({ ...EVERYTHING, isThisLog: isThisLog && !everyLog }));
    },
  });
  const bringIn = () => (project ? pick() : openReview(archive, 'add', 'library'));

  /** This one, and then the others. The list stays under the player, so its ⋯ only has to close for it. */
  const listed = useRef(clips);
  listed.current = clips;
  const watch = useCallback(
    (id: string) => {
      const clip = listed.current.find((candidate) => candidate.id === id);
      // A second quick tap comes while the player is on its way.
      if (clip && !working.current && isBack.current && archive.current()) {
        const pages = attemptPages(playedFrom(clip, listed.current), null);
        openOwnVideos({ own: fixedVideos(archive.owner, pages) });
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
        openVideo({ video, list: { videos, from: { kind: 'climb', boardName, uuid: climbUuid, name: climbName } } });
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
  const compare = useCompareSelected({ archive, run, begin, done: stop });
  const canCompare = useCompareTriesOn();
  const { canWatch, canPost } = useClimbVideoAccess();
  const menu = useSelectionMenu({
    archive,
    selected: chosen,
    facts: {
      canCompare: !!canCompare,
      canWatch,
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
    onChangeClimb: () => setMoving([...chosen].sort((left, right) => left.recordedAt - right.recordedAt)),
  });
  const mayPost = canWatch && canPost && isVideoCutAvailable();
  const { sends, isNewestOnly } = sendsToPost(chosen, (clip) => mayPost && eligibleSend(clip));
  const note = selectionNote(t, leftOut(chosen, isOnBoardsesh), isNewestOnly);

  const stopMoving = useCallback(() => setMoving(undefined), []);
  const move = (to: AttemptProject) => {
    if (!moving || moving.every((clip) => projectKey(clip) === projectKey(to))) {
      return stopMoving();
    }
    void run(async () => {
      try {
        const ids = moving.map(({ id }) => id);
        await moveAttempts(archive, ids, to, isPostGone);
        stop();
        const name = nameOf(to.climbName);
        setNotice(t('attempts.moved', { count: ids.length, name }));
      } finally {
        stopMoving();
      }
    }, t('attempts.changeFailed'));
  };

  const postingSheet = usePostingSheet();
  const isSelecting = selected !== null;
  const isFocused = useIsFocused();
  useEffect(() => {
    if (!isFocused || !(busy || isSelecting) || isFilming || moving) {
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
  }, [isFocused, busy, isSelecting, isFilming, moving, working, cloud, stop]);

  const film = () => {
    setProblem(undefined);
    setFilter(({ isThisLog }) => ({ ...EVERYTHING, isThisLog }));
    setFilming(true);
  };
  const add: CompareMenuAction[] = [
    ...(project && isBoardCodeScannerAvailable()
      ? [{ label: t('attempts.record'), systemIcon: 'video', onSelect: film }]
      : []),
    { label: t('attempts.import'), systemIcon: 'photo.on.rectangle', onSelect: bringIn },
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
  if (moving) {
    return <MoveAttempts archive={archive} clips={moving} busy={busy} onMove={move} onClose={stopMoving} />;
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
        toSort={toSort.count}
        onSort={() => openSorting(archive)}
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
        onPost={() => postSelectedSends(archive, sends)}
        add={add}
        isBusy={busy}
        rest={resolveRest()}
        onEndReached={onEndReached}
        onShowMore={showMore}
        onRetry={library.reload}
        onImport={bringIn}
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
