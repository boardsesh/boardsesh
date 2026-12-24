import { useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useUpdateTick } from '@boardsesh/board-react';
import { logbookNoteSaved } from '@boardsesh/analytics';
import { clampNote, isNoteChanged, logStatus, minutesSinceLog, noteText } from './logbook-note';
import type { LogbookNoteTarget } from './use-logbook-note-sheet';
import { track } from '../../../lib/analytics';
import { nowMs } from '../../../lib/clock';
import { hapticError } from '../../../lib/haptics';
import { getCredentialGeneration } from '../../../lib/privacy/privacy-cache';
import { useConfirm } from '../../../providers/dialog-provider';

type Drafts = Readonly<Record<string, string>>;

export type OpenComposer = {
  /** The log it is open on. */
  uuid: string;
  /** That log was saved while it was still open. */
  onSaved: (comment: string) => void;
};

function withoutDraft(drafts: Drafts, uuid: string): Drafts {
  const { [uuid]: _dropped, ...rest } = drafts;
  return rest;
}

function withUuid(uuids: ReadonlySet<string>, uuid: string): ReadonlySet<string> {
  return new Set([...uuids, uuid]);
}

function withoutUuid(uuids: ReadonlySet<string>, uuid: string): ReadonlySet<string> {
  return new Set([...uuids].filter((kept) => kept !== uuid));
}

/**
 * The unsaved words of every log written about since the player opened, and the
 * saves in flight. Everything is keyed by the log's uuid: a crew can move the
 * climber on mid-save, so one log's words, wait or failure must never show on
 * another's. One store for the player, over both places the composer opens from.
 */
export function useNoteDrafts() {
  const { t } = useTranslation('session');
  const { t: tCommon } = useTranslation('common');
  const confirm = useConfirm();
  // A promise per save: `mutate`'s own callbacks run only for the newest call.
  const { mutateAsync: updateTick } = useUpdateTick();

  const [drafts, setDrafts] = useState<Drafts>({});
  const [savingUuids, setSavingUuids] = useState<ReadonlySet<string>>(() => new Set<string>());
  const [failedUuids, setFailedUuids] = useState<ReadonlySet<string>>(() => new Set<string>());

  // Read when a save lands, which can be long after the render that sent it.
  const latest = useRef({ drafts, confirm });
  latest.current = { drafts, confirm };
  const inFlight = useRef(new Set<string>());
  // The composer on screen. Null once the player is gone too, so a save that
  // fails after that still says so.
  const open = useRef<OpenComposer | null>(null);
  const attach = useCallback((composer: OpenComposer) => {
    open.current = composer;
    return () => {
      // The other home's composer may have opened since.
      if (open.current === composer) {
        open.current = null;
      }
    };
  }, []);

  const write = useCallback((uuid: string, text: string) => {
    setDrafts((current) => ({ ...current, [uuid]: clampNote(text) }));
    setFailedUuids((current) => withoutUuid(current, uuid));
  }, []);

  const discard = useCallback((uuid: string) => {
    setDrafts((current) => withoutDraft(current, uuid));
    setFailedUuids((current) => withoutUuid(current, uuid));
  }, []);

  const save = useCallback(
    async function saveNote(target: LogbookNoteTarget, text: string): Promise<void> {
      const { entry, climb, surface } = target;
      const { uuid } = entry;
      if (!isNoteChanged(text, entry) || inFlight.current.has(uuid)) {
        return;
      }
      const comment = text.trim();
      const generation = getCredentialGeneration();
      inFlight.current.add(uuid);
      setSavingUuids((current) => withUuid(current, uuid));
      setFailedUuids((current) => withoutUuid(current, uuid));
      let landed = true;
      try {
        await updateTick({ uuid, input: { comment } });
      } catch {
        landed = false;
      }
      inFlight.current.delete(uuid);
      setSavingUuids((current) => withoutUuid(current, uuid));
      // Another account is signed in by now: nothing here is theirs to see or resend.
      if (generation !== getCredentialGeneration()) {
        return;
      }

      if (landed) {
        if (comment.length > 0) {
          const event = logbookNoteSaved({
            surface,
            result: logStatus(entry),
            minutesSinceLog: minutesSinceLog(entry, nowMs()),
            edited: noteText(entry) !== null,
          });
          track(event.name, event.properties);
        }
        setDrafts((current) => withoutDraft(current, uuid));
        if (open.current?.uuid === uuid) {
          open.current.onSaved(comment);
        }
        return;
      }

      // The words stay in their draft either way.
      setFailedUuids((current) => withUuid(current, uuid));
      hapticError();
      if (open.current?.uuid === uuid) {
        return;
      }
      // A dialog, not a toast: iOS toasts draw behind `/play`.
      const again = await latest.current.confirm({
        title: t('mobile.logbook.note.lateFailureTitle'),
        message: t('mobile.logbook.note.lateFailureMessage', { climb: climb.name }),
        confirmLabel: tCommon('actions.retry'),
        cancelLabel: tCommon('actions.close'),
      });
      const draft = latest.current.drafts[uuid];
      if (again && draft !== undefined && generation === getCredentialGeneration()) {
        await saveNote(target, draft);
      }
    },
    [updateTick, t, tCommon],
  );

  return useMemo(
    () => ({ drafts, savingUuids, failedUuids, write, discard, save, attach }),
    [drafts, savingUuids, failedUuids, write, discard, save, attach],
  );
}

export type NoteDrafts = ReturnType<typeof useNoteDrafts>;
