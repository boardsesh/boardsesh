import type { ImportStep } from '../../../components/attempts/open-review';
import { subscribeArchive } from '../../attempts/changes';
import { importPipeline } from '../../attempts/import-pipeline/pipeline';
import { currentArchive } from '../../attempts/use-archive';
import { longTasks } from '../registry';
import { importStep, runTaskId } from './import-run-record';
import { openImported } from './open-imported';

/** A tap on a message can start the app, and then the videos are not there yet. After this long nobody waits for them. */
const WAIT_MS = 10_000;

const untilThere = () =>
  new Promise<void>((resolve) => {
    const settle = () => {
      clearTimeout(timer);
      leave();
      resolve();
    };
    const leave = subscribeArchive(() => {
      if (currentArchive()) {
        settle();
      }
    });
    const timer = setTimeout(settle, WAIT_MS);
  });

/** From the message about an import, which says where it was then. The import that is there now knows better. */
export async function openImportRun(said: ImportStep): Promise<void> {
  if (!currentArchive()) {
    await untilThere();
  }
  const run = importPipeline.snapshot();
  const record = run ? longTasks.get(runTaskId(run)) : undefined;
  await openImported(record ? importStep(record.state) : said);
}
