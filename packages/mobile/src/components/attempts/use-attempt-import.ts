import { useTranslation } from 'react-i18next';
import type { AttemptProject } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { importAttempts } from './import-attempts';
import { hadNoPicker, hadNoRoom } from './open-intake';
import { useImportGate } from './use-import-gate';
import { useLinkQuestions } from './use-link-questions';
import type { useOneAtATime } from './use-one-at-a-time';

type Options = Pick<ReturnType<typeof useOneAtATime>, 'run' | 'setProblem' | 'setNotice'> & {
  archive: Archive;
  project: AttemptProject;
  onSaved: () => void;
};

/** Videos from the phone onto one climb. */
export function useAttemptImport({ archive, project, run, setProblem, setNotice, onSaved }: Options) {
  const { t } = useTranslation('video');
  const { t: session } = useTranslation('session');
  const gate = useImportGate();
  const ask = useLinkQuestions();
  const bringIn = async () => {
    const way = await gate.pass();
    if (!way || !archive.current()) {
      return;
    }
    const came = await importAttempts(archive, project, { way, ask });
    if (!came) {
      return;
    }
    const { saved, total, repeats, elsewhere, copied } = came;
    if (saved > 0) {
      onSaved();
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
    ].filter((note) => note !== false);
    if (notes.length) {
      setNotice(notes.join(' '));
    }
  };
  const pick = () =>
    void run(async () => {
      try {
        await bringIn();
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
