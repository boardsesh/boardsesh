import { useTranslation } from 'react-i18next';
import { videoImportStarted } from '@boardsesh/analytics';
import type { AttemptProject } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { trackVideoImport } from '../../lib/track-video-import';
import { importAttempts } from './import-attempts';
import type { ImportWay } from './import-way';
import { hadNoPicker, hadNoRoom } from './open-intake';
import { useImportGate } from './use-import-gate';
import { useLinkQuestions } from './use-link-questions';
import type { useOneAtATime } from './use-one-at-a-time';

type Options = Pick<ReturnType<typeof useOneAtATime>, 'run' | 'setProblem' | 'setNotice'> & {
  archive: Archive;
  /** Null where there is no single climb to put them on. Then nothing picks. */
  project: AttemptProject | null;
  /** Something to see in the list. `everyLog`: not all of it is on the log they came from. */
  onSaved: (shows: { everyLog: boolean }) => void;
};

/** Videos from the phone onto one climb. */
export function useAttemptImport({ archive, project, run, setProblem, setNotice, onSaved }: Options) {
  const { t } = useTranslation('video');
  const { t: session } = useTranslation('session');
  const gate = useImportGate();
  const ask = useLinkQuestions();
  /** `passed`: the gate and the count of this import are behind them already (`use-climb-add.ts`). */
  const bringIn = async (passed?: ImportWay) => {
    if (!project) {
      return;
    }
    if (!passed) {
      trackVideoImport(videoImportStarted('climb'));
    }
    const way = passed ?? (await gate.pass());
    if (!way || !archive.current()) {
      return;
    }
    const came = await importAttempts(archive, project, { way, ask });
    if (!came) {
      return;
    }
    const { saved, total, repeats, isOnOtherLog, elsewhere, canMove, copied } = came;
    if (saved > 0 || repeats > 0) {
      onSaved({ everyLog: isOnOtherLog });
    }
    if (saved < total) {
      setProblem(t('attempts.importPartial', { saved, total }));
    }
    const notes = [
      copied > 0 && t('linking.copied', { count: copied }),
      repeats > 0 && t('bulk.arriving.repeats', { count: repeats }),
      elsewhere.length > 0 &&
        t('linking.elsewhere', {
          count: elsewhere.length,
          name: elsewhere[0] || session('detail.unknownClimb'),
        }),
      elsewhere.length > 0 && canMove && t('linking.elsewhereMove', { count: elsewhere.length }),
    ].filter((note) => note !== false);
    if (notes.length) {
      setNotice(notes.join(' '));
    }
  };
  const pick = (passed?: ImportWay) =>
    void run(async () => {
      try {
        await bringIn(passed);
      } catch (failure) {
        if (await hadNoRoom(failure)) {
          setProblem(t('linked.room'));
        } else if (hadNoPicker(failure)) {
          setProblem(t('bulk.arriving.noPicker'));
        } else {
          throw failure;
        }
      }
    }, t('attempts.importFailed'));
  return { gate, pick };
}
