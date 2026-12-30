import { useCallback, useMemo } from 'react';
import type { TaskRecord } from '@boardsesh/long-tasks';
import type { ImportRun } from '../../lib/attempts/import-pipeline/state';
import { idsToSort } from '../../lib/attempts/import-wizard/run-items';
import type { ReviewClip } from '../../lib/attempts/review';
import type { Archive } from '../../lib/attempts/use-archive';
import { importStep, runTaskId } from '../../lib/long-tasks/adapters/import-run-record';
import { useTask, useTaskActions } from '../../lib/long-tasks/hooks';
import { useWaitingClips } from '../attempts/use-waiting-clips';
import { HomeImportHeroView } from '../home/jump-back-in/HomeImportHeroView';
import { openImportFromHome, trackImportTap } from '../home/jump-back-in/open-import-from-home';
import { useHeroStills } from '../home/jump-back-in/use-hero-stills';
import { useTaskWords } from '../task-progress/task-words';
import { heroVideoIds, runHeroState } from './run-hero-state';
import { useSendsToPost } from './use-sends-to-post';

type Props = { archive: Archive; run: ImportRun };
type CardProps = Props & { record: TaskRecord };

const NO_CLIPS: readonly ReviewClip[] = [];

/**
 * Home's card for an import of the pipeline, from the picker to its sends. It goes by the import's task, so clearing
 * that takes the card away too, and nothing is stored for it.
 */
export function HomeRunHero({ archive, run }: Props) {
  const record = useTask(runTaskId(run));
  if (!record) {
    return null;
  }
  const Hero = record.state.is === 'done' ? DoneHero : OpenHero;
  return <Hero key={record.id} archive={archive} run={run} record={record} />;
}

function OpenHero({ archive, run, record }: CardProps) {
  const words = useTaskWords();
  const { retry, clear } = useTaskActions(record.id);
  const waiting = useWaitingClips(archive).clips ?? NO_CLIPS;
  const said = { title: words.title(record), status: words.status(record) };
  const state = runHeroState(run, record, said, retry !== undefined);
  const stills = useHeroStills(archive, waiting, heroVideoIds(run, state.kind));
  const step = state.kind === 'look' ? 'check' : importStep(record.state);
  const open = useCallback(() => openImportFromHome(step), [step]);
  return (
    <HomeImportHeroView
      state={state}
      stills={stills}
      onOpen={open}
      onRetry={retry}
      onHide={state.kind === 'ended' ? clear : undefined}
    />
  );
}

const openDone = () => openImportFromHome('done');

function DoneHero({ archive, run, record }: CardProps) {
  const words = useTaskWords();
  const { clear } = useTaskActions(record.id);
  const waiting = useWaitingClips(archive).clips;
  const { clips, covers, post } = useSendsToPost({
    archive,
    videoIds: idsToSort(run),
    waiting: waiting ?? NO_CLIPS,
    isShown: waiting !== null,
  });
  const pictured = covers.length ? covers : clips;
  const pictureIds = useMemo(() => pictured.map(({ id }) => id), [pictured]);
  const stills = useHeroStills(archive, pictured, pictureIds);
  return (
    <HomeImportHeroView
      state={{ kind: 'done', title: words.title(record), toPost: covers.length }}
      stills={stills}
      onOpen={openDone}
      onPost={() => {
        trackImportTap('post');
        post();
      }}
      onHide={clear}
    />
  );
}
