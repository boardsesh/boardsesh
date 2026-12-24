import { useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { BoardName } from '@boardsesh/shared-schema';
import { useUpdateTick } from '@boardsesh/board-react';
import { logbookNoteSaved, type LogbookNoteSurface } from '@boardsesh/analytics';
import { LogbookNoteSheetView, type NoteStarter } from './LogbookNoteSheetView';
import { ledgerDayKeys } from './day-label';
import { formatLogPlace, formatLogResult, formatNoteAudience, formatNoteQuestion } from './log-lines';
import {
  clampNote,
  insertStarter,
  isNoteChanged,
  logStatus,
  minutesSinceLog,
  noteStarters,
  noteText,
  type NoteStarterId,
} from './logbook-note';
import type { LogbookNoteTarget } from './use-logbook-note-sheet';
import { useGradeFormat } from '../../../hooks/use-grade-format';
import { useUnsavedSheetGuard } from '../../../hooks/use-unsaved-sheet-guard';
import { track } from '../../../lib/analytics';
import { resolveTickDefaultGradeName } from '../../../lib/boardsesh-grade-display';
import { nowMs } from '../../../lib/clock';
import { useContentAudience } from '../../../lib/graphql/hooks/use-resource-privacy';
import { hapticError } from '../../../lib/haptics';

type LogbookNoteSheetProps = {
  /** The log to write about; null while the sheet is closed. */
  target: LogbookNoteTarget | null;
  boardName: BoardName;
  /** The angle the climb is shown at: its grade is only quoted for a log at that angle. */
  angle: number;
  boardseshActive: boolean;
  surface: LogbookNoteSurface;
  onClose: () => void;
};

/**
 * Adds or edits the note on one of the climber's own logs, and nothing else on
 * it: the save sends `comment` alone, so the result, date and grade stay as
 * they were logged.
 *
 * The host keeps this mounted after its first open. A draft is kept here with
 * the log it was typed for, so a crew's climb change that closes the sheet
 * mid-sentence loses nothing: opening that log's note again brings the words back.
 */
export function LogbookNoteSheet({
  target,
  boardName,
  angle,
  boardseshActive,
  surface,
  onClose,
}: LogbookNoteSheetProps) {
  const { t } = useTranslation('session');
  const { formatGrade } = useGradeFormat();

  // The last log stays drawn while the sheet animates out.
  const [held, setHeld] = useState<LogbookNoteTarget | null>(target);
  if (target !== null && target !== held) {
    setHeld(target);
  }
  const shown = target ?? held;
  const entry = shown?.entry ?? null;
  const visible = target !== null;

  const [draft, setDraft] = useState<{ uuid: string; text: string } | null>(null);
  const [failedUuid, setFailedUuid] = useState<string | null>(null);
  const text = draft !== null && draft.uuid === entry?.uuid ? draft.text : (entry?.comment ?? '');
  const changed = entry !== null && isNoteChanged(text, entry);

  const { mutate: updateTick, isPending } = useUpdateTick();
  const { data: audience } = useContentAudience('tick', entry?.uuid);

  const guard = useUnsavedSheetGuard({
    visible,
    dirty: changed,
    busy: isPending,
    onClose,
    onDiscard: () => setDraft(null),
    scope: entry?.uuid,
  });

  const write = useCallback(
    (next: string) => {
      if (entry) {
        setDraft({ uuid: entry.uuid, text: clampNote(next) });
        setFailedUuid(null);
      }
    },
    [entry],
  );
  const handleInsertStarter = useCallback((starter: string) => write(insertStarter(text, starter)), [write, text]);

  // What the sheet is open on when the save lands, which can be another log.
  const openUuid = useRef<string | null>(null);
  openUuid.current = target?.entry.uuid ?? null;

  const handleSave = useCallback(() => {
    if (!entry || !changed || isPending) {
      return;
    }
    const comment = text.trim();
    const { uuid } = entry;
    setFailedUuid(null);
    updateTick(
      { uuid, input: { comment } },
      {
        onSuccess: () => {
          if (comment.length > 0) {
            const event = logbookNoteSaved({
              surface,
              result: logStatus(entry),
              minutesSinceLog: minutesSinceLog(entry, nowMs()),
              edited: noteText(entry) !== null,
            });
            track(event.name, event.properties);
          }
          setDraft((current) => (current?.uuid === uuid ? null : current));
          if (openUuid.current === uuid) {
            // The saved words stay in the field while the sheet animates out.
            setHeld((current) => current && { ...current, entry: { ...current.entry, comment } });
            onClose();
          }
        },
        // The words stay in the field: only the message under the bar is new.
        onError: () => {
          setFailedUuid(uuid);
          hapticError();
        },
      },
    );
  }, [entry, changed, isPending, text, updateTick, surface, onClose]);

  const climb = shown?.climb ?? null;
  // The shown grade belongs to the shown angle. A log at another angle gets none
  // rather than the wrong one.
  const grade =
    climb && entry?.angle === angle
      ? formatGrade(resolveTickDefaultGradeName(climb, boardseshActive, boardName) ?? climb.difficulty, boardName)
      : null;
  const starters = useMemo<NoteStarter[]>(() => {
    const words = (id: NoteStarterId): string => {
      switch (id) {
        case 'crux':
          return t('mobile.logbook.note.starterCrux');
        case 'reachy':
          return t('mobile.logbook.note.starterReachy');
        case 'soft':
          return t('mobile.logbook.note.starterSoft', { grade });
        case 'nextTime':
          return t('mobile.logbook.note.starterNextTime');
      }
    };
    return noteStarters(grade).map((id) => ({ id, text: words(id) }));
  }, [grade, t]);

  if (!entry || !climb) {
    return null;
  }
  const status = logStatus(entry);
  return (
    <LogbookNoteSheetView
      visible={visible}
      subtitle={grade ? `${climb.name} · ${grade}` : climb.name}
      status={status}
      result={formatLogResult(entry, t)}
      place={formatLogPlace(entry, ledgerDayKeys(nowMs()), t)}
      question={formatNoteQuestion(status, t)}
      text={text}
      onChangeText={write}
      audience={formatNoteAudience(audience?.audience, t)}
      starters={starters}
      onInsertStarter={handleInsertStarter}
      canSave={changed}
      saving={isPending}
      error={failedUuid === entry.uuid ? t('mobile.logbook.note.saveFailed') : null}
      onSave={handleSave}
      onCancel={guard.requestClose}
      onDisplaced={onClose}
      enablePanDownToClose={guard.enablePanDownToClose}
    />
  );
}
