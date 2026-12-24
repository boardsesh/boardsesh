import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LogbookNoteSheetView, type NoteStarter } from './LogbookNoteSheetView';
import { ledgerDayKeys } from './day-label';
import {
  formatLogPlace,
  formatLogResult,
  formatNoteAudience,
  formatNoteQuestion,
  formatClimbSubtitle,
} from './log-lines';
import { insertStarter, isNoteChanged, logStatus, noteStarters, type NoteStarterId } from './logbook-note';
import type { LogbookNoteTarget } from './use-logbook-note-sheet';
import type { NoteDrafts } from './use-note-drafts';
import { statsAreFromAnotherSprayAngle } from '../spray-stats-angle';
import { useGradeFormat } from '../../../hooks/use-grade-format';
import { useUnsavedSheetGuard } from '../../../hooks/use-unsaved-sheet-guard';
import { resolveTickDefaultGradeName } from '../../../lib/boardsesh-grade-display';
import { nowMs } from '../../../lib/clock';
import { useContentAudience } from '../../../lib/graphql/hooks/use-resource-privacy';

type LogbookNoteSheetProps = {
  /** The log to write about; null while the sheet is closed. */
  target: LogbookNoteTarget | null;
  /** Every log's unsaved words, shared by both places this sheet opens from. */
  drafts: NoteDrafts;
  /** Set when this is mounted inside another sheet: that sheet's managed id. */
  parentSheetId?: string;
  boardseshActive: boolean;
  onClose: () => void;
};

/**
 * Adds or edits the note on one of the climber's own logs, and nothing else on
 * it: the save sends `comment` alone, so the result, date and grade stay as
 * they were logged.
 *
 * The host keeps this mounted after its first open, and every log's unsaved
 * words with it (`useNoteDrafts`), so a crew's climb change that closes the
 * sheet mid-sentence loses nothing: opening that log's note again brings them back.
 */
export function LogbookNoteSheet({
  target,
  drafts: { drafts, savingUuids, failedUuids, write, discard, save, attach },
  parentSheetId,
  boardseshActive,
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
  const uuid = entry?.uuid ?? null;
  const visible = target !== null;

  const handleSaved = useCallback(
    (comment: string) => {
      // The saved words stay in the field while the sheet animates out.
      setHeld((current) => current && { ...current, entry: { ...current.entry, comment } });
      onClose();
    },
    [onClose],
  );
  const openUuid = target?.entry.uuid ?? null;
  useEffect(
    () => (openUuid === null ? undefined : attach({ uuid: openUuid, onSaved: handleSaved })),
    [openUuid, attach, handleSaved],
  );
  const text = (uuid === null ? undefined : drafts[uuid]) ?? entry?.comment ?? '';
  const changed = entry !== null && isNoteChanged(text, entry);
  const saving = uuid !== null && savingUuids.has(uuid);

  const { data: audience } = useContentAudience('tick', entry?.uuid);

  const guard = useUnsavedSheetGuard({
    visible,
    dirty: changed,
    busy: saving,
    onClose,
    onDiscard: () => {
      if (uuid !== null) {
        discard(uuid);
      }
    },
    scope: entry?.uuid,
  });

  const handleChangeText = useCallback(
    (next: string) => {
      if (uuid !== null && !saving) {
        write(uuid, next);
      }
    },
    [uuid, saving, write],
  );
  const handleInsertStarter = useCallback(
    (starter: string) => handleChangeText(insertStarter(text, starter)),
    [handleChangeText, text],
  );
  const handleSave = useCallback(() => {
    if (target) {
      void save(target, text);
    }
  }, [save, target, text]);

  // The climb's grade is the one it had where the composer was opened. A log at
  // another angle gets none rather than the wrong one, and so does a spray climb
  // whose numbers come from another angle.
  const resolveGrade = (): string | null => {
    if (!shown || shown.entry.angle !== shown.angle) {
      return null;
    }
    const { climb, boardName, angle } = shown;
    if (statsAreFromAnotherSprayAngle(boardName, climb, angle)) {
      return null;
    }
    return formatGrade(resolveTickDefaultGradeName(climb, boardseshActive, boardName) ?? climb.difficulty, boardName);
  };
  const grade = resolveGrade();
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

  if (!shown || !entry) {
    return null;
  }
  const status = logStatus(entry);
  return (
    <LogbookNoteSheetView
      visible={visible}
      presenterGroup={parentSheetId === undefined ? undefined : `logbook-note:${parentSheetId}`}
      parentSheetId={parentSheetId}
      subtitle={formatClimbSubtitle(shown.climb.name, grade)}
      status={status}
      result={formatLogResult(entry, t)}
      place={formatLogPlace(entry, ledgerDayKeys(nowMs()), t)}
      question={formatNoteQuestion(status, t)}
      text={text}
      onChangeText={handleChangeText}
      audience={formatNoteAudience(audience?.audience, t)}
      starters={starters}
      onInsertStarter={handleInsertStarter}
      canSave={changed}
      saving={saving}
      error={failedUuids.has(entry.uuid) ? t('mobile.logbook.note.saveFailed') : null}
      onSave={handleSave}
      onCancel={guard.requestClose}
      onDisplaced={onClose}
      enablePanDownToClose={guard.enablePanDownToClose}
    />
  );
}
