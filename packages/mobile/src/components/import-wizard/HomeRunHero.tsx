import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { buildQueue, newPass } from '../../lib/attempts/check-questions/queue';
import type { ReadyImport } from '../../lib/attempts/import-pipeline/last-launch';
import { countOf, type ImportRun } from '../../lib/attempts/import-pipeline/state';
import { cardsFor } from '../../lib/attempts/import-wizard/check-pass';
import { idsToSort } from '../../lib/attempts/import-wizard/run-items';
import type { ReviewClip } from '../../lib/attempts/review';
import type { Archive } from '../../lib/attempts/use-archive';
import { runTaskId } from '../../lib/long-tasks/adapters/import-run-record';
import { useTask, useTaskActions } from '../../lib/long-tasks/hooks';
import { useImportPass } from '../attempts/use-import-run';
import { useWaitingClips } from '../attempts/use-waiting-clips';
import { canHide, type HomeImportState } from '../home/jump-back-in/home-import-state';
import { HomeImportHeroView } from '../home/jump-back-in/HomeImportHeroView';
import {
  hideImportOnHome,
  openImportFromHome,
  openWaitingFromHome,
  trackImportTap,
} from '../home/jump-back-in/open-import-from-home';
import { useHeroStills } from '../home/jump-back-in/use-hero-stills';
import { useTaskWords } from '../task-progress/task-words';
import { openVideoIds, otherVideoIds, runHeroPlan } from './run-hero-state';
import { useCheckContext } from './use-check-context';
import { useRunParts } from './use-run-parts';
import { useSendsToPost } from './use-sends-to-post';

type Props = { archive: Archive; run: ImportRun };

const NO_CLIPS: readonly ReviewClip[] = [];

/** Home's card for an import of the pipeline, and for all that waits once that import has no questions. */
export function HomeRunHero({ archive, run }: Props) {
  const taskId = runTaskId(run);
  const record = useTask(taskId);
  const { retry, clear } = useTaskActions(taskId);
  const words = useTaskWords();
  const pass = useImportPass();
  const { clips } = useWaitingClips(archive);
  const waiting = clips ?? NO_CLIPS;
  const open = openVideoIds(run, pass);
  const others = otherVideoIds(run, waiting, pass);
  const plan = runHeroPlan(run, {
    task: record && {
      record,
      title: words.title(record),
      status: words.status(record),
      canRetry: retry !== undefined,
    },
    openCount: open.length,
    otherCount: clips && others.length,
  });
  const hide = useCallback(() => {
    hideImportOnHome(archive, run.id);
    // One that is over has nothing left to say in the list of tasks either.
    clear?.();
  }, [archive, run.id, clear]);

  if (plan === null) {
    return null;
  }
  if (plan === 'done') {
    return (
      <DoneHero
        archive={archive}
        imported={{ id: run.id, videoIds: idsToSort(run) }}
        waiting={waiting}
        repeats={countOf(run.videos, 'repeat')}
        onHide={hide}
      />
    );
  }
  const { state, opens } = plan;
  const isLook = state.kind === 'look';
  const ofRun = isLook ? open : idsToSort(run);
  const card = {
    archive,
    waiting,
    state,
    videoIds: opens === 'waiting' ? others : ofRun,
    onOpen: opens === 'waiting' ? openWaitingFromHome : () => openImportFromHome(opens),
    onRetry: retry && (() => tryAgain(retry)),
    onHide: canHide(state) ? hide : undefined,
  };
  // It can wait for days for the logbook. Its videos can be asked about meanwhile, though no count is to be trusted.
  return state.kind === 'importing' && run.waitingFor === 'logbook' ? (
    <AwaitingHero {...card} state={state} run={run} />
  ) : (
    <OpenHero {...card} />
  );
}

function tryAgain(retry: () => void) {
  trackImportTap('importRetry');
  retry();
}

type OpenProps = {
  archive: Archive;
  waiting: readonly ReviewClip[];
  state: HomeImportState;
  videoIds: readonly string[];
  onOpen: () => void;
  onRetry?: () => void;
  onHide?: () => void;
};

function OpenHero({ archive, waiting, videoIds, ...card }: OpenProps) {
  return <HomeImportHeroView {...card} stills={useHeroStills(archive, waiting, videoIds)} />;
}

const openCheck = () => openImportFromHome('check');

type AwaitingProps = OpenProps & { run: ImportRun; state: Extract<HomeImportState, { kind: 'importing' }> };

/** Offers Check as soon as that has a card to show, by the same rules (`wizardStep`). */
function AwaitingHero({ run, ...card }: AwaitingProps) {
  const { archive, waiting, state } = card;
  const pass = useImportPass() ?? newPass;
  const { context, isReading } = useCheckContext(archive, run, waiting);
  const parts = useRunParts(archive, run.id);
  const canCheck = useMemo(() => {
    const scope = parts && new Set([...idsToSort(run), ...parts]);
    return !isReading && scope !== null && cardsFor(buildQueue(waiting, context, pass), waiting, scope).length > 0;
  }, [isReading, waiting, context, pass, run, parts]);
  return <OpenHero {...card} state={{ ...state, canCheck }} onOpen={canCheck ? openCheck : card.onOpen} />;
}

const openDone = () => openImportFromHome('done');

type DoneProps = {
  archive: Archive;
  imported: ReadyImport;
  waiting: readonly ReviewClip[];
  isRestored?: boolean;
  repeats?: number;
  onHide: () => void;
};

/** In the words of the import's last page. Its task has none to go by: closing the list of tasks clears that. */
export function DoneHero({ archive, imported, waiting, repeats = 0, isRestored, onHide }: DoneProps) {
  const { t } = useTranslation('video');
  const parts = useRunParts(archive, imported.id);
  const { ids, count, clips, covers, isKnown, post } = useSendsToPost({
    archive,
    videoIds: parts && [...imported.videoIds, ...parts],
    waiting,
    isShown: true,
  });
  const loaded = covers.length ? covers : clips;
  const pictured = isKnown ? loaded : NO_CLIPS;
  const pictureIds = useMemo(() => pictured.map(({ id }) => id), [pictured]);
  const stills = useHeroStills(archive, pictured, pictureIds);
  if (isRestored && (!isKnown || !covers.length)) {
    return null;
  }
  const title = () => {
    if (count === null) {
      return t('attempts.import');
    }
    if (count > 0) {
      return t('wizard.done.saved', { count });
    }
    return repeats > 0 ? t('bulk.arriving.repeats', { count: repeats }) : t('wizard.done.none');
  };
  return (
    <HomeImportHeroView
      state={{ kind: 'done', title: title(), toPost: isKnown ? covers.length : null, places: count ?? ids.length }}
      stills={stills}
      onOpen={openDone}
      onPost={() => {
        trackImportTap('post');
        post();
      }}
      onHide={onHide}
    />
  );
}
