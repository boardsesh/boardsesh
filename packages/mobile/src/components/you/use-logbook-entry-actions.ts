// What a Logbook row's gestures do to its entry: swipe to edit, swipe to
// delete behind a confirm, the day-entries chooser for a row that collapses
// several same-day ticks, the long-press climb actions sheet, and which log its
// Likes and comments are of.

import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { renderBoardToPlaylistConfig } from '../../lib/playlists/board-details-for-playlist';
import { tickToClimb } from '../../lib/tick-to-climb';
import { useConfirm } from '../../providers/dialog-provider';
import { useDrawerHost } from '../../providers/drawer-host-provider';
import { useLogbookDeleteActions, usePendingLogbookDeletes } from '../../providers/logbook-delete-provider';
import { socialOf } from '../climb-videos/use-row-social';
import { useVideosOnLogs } from '../climb-videos/use-videos-on-logs';
import type { BottomSheet } from '../sheet-presentation';
import { askToDeleteLogs } from './ask-to-delete-logs';
import type { LogbookGroupUnit } from './logbook-list-rows';

type EntryGestureMethod = 'swipe' | 'a11y';

/** What the climber is choosing one of several same-day entries for. */
export type LogbookEntryIntent = 'edit' | 'delete' | 'social';

type EntryChooser = {
  intent: LogbookEntryIntent;
  entries: AscentFeedItem[];
  method: EntryGestureMethod;
};

export type UseLogbookEntryActionsOptions = {
  /** Edit and delete are the owner's; another climber's rows only open their actions. */
  viewerIsOwner: boolean;
  /** Opens the likes and comments of one log. */
  onOpenSocial: (entry: AscentFeedItem) => void;
};

export function useLogbookEntryActions({ viewerIsOwner, onOpenSocial }: UseLogbookEntryActionsOptions) {
  const { t } = useTranslation('you');
  const { getClimbActions } = useDrawerHost();
  const hiddenTickUuids = usePendingLogbookDeletes();
  const { scheduleDelete, getDeleteScope } = useLogbookDeleteActions();

  const editSheetRef = useRef<BottomSheet | null>(null);
  const [editAscent, setEditAscent] = useState<AscentFeedItem | null>(null);
  const closeEditSheet = useCallback(() => setEditAscent(null), []);

  // Day-entries chooser for grouped rows: swipe-edit/delete on a row that
  // collapses several same-day entries must act on ONE tick, so the climber
  // picks which. Single-entry rows act directly, as before.
  const [chooser, setChooser] = useState<EntryChooser | null>(null);
  const chooserOpenRef = useRef(false);
  chooserOpenRef.current = chooser != null;
  const closeChooser = useCallback(() => setChooser(null), []);
  // Entries waiting out their Undo window leave the sheet at once, so the next
  // pick is the next mislog; an Undo puts the entry back.
  const visibleChooserEntries = useMemo(
    () => chooser?.entries.filter((chooserEntry) => !hiddenTickUuids.has(chooserEntry.uuid)) ?? [],
    [chooser, hiddenTickUuids],
  );
  const chooserEmptied = chooser != null && visibleChooserEntries.length === 0;
  useEffect(() => {
    if (chooserEmptied) {
      setChooser(null);
    }
  }, [chooserEmptied]);

  const openEditSheet = useCallback((ascent: AscentFeedItem) => {
    setEditAscent(ascent);
    // Pin to the first detent explicitly rather than `present()`, which reopens
    // at whatever detent the sheet last rested at (sticky across opens on iOS).
    // Android is deterministic either way — `androidContentSized` gives the edit
    // sheet one content-fitted state there, so index 0 IS that state.
    editSheetRef.current?.snapToIndex(0);
  }, []);

  // Swipe left-to-right → edit this tick (owner-only). The old tap behaviour.
  const handleEdit = useCallback(
    (ascent: AscentFeedItem, method: EntryGestureMethod = 'swipe') => {
      if (chooserOpenRef.current) {
        return;
      }
      const unit = ascent as LogbookGroupUnit;
      if (unit.groupItems && unit.groupItems.length > 1) {
        setChooser({ intent: 'edit', entries: unit.groupItems, method });
        return;
      }
      openEditSheet(ascent);
    },
    [openEditSheet],
  );

  // Swipe right-to-left (or the a11y action) → delete this tick, owner-only and
  // confirm-guarded: DELETE_TICK permanently removes the Boardsesh entry,
  // so a one-gesture commit is banned. The uuid is captured BEFORE the await —
  // the dialog blocks touches, not data, and FlashList can recycle the source
  // row onto a different ascent while it's up. The optimistic removal from the
  // feed is hidden locally during Undo; the persistent owner commits later.
  // Several deletes can sit in their Undo windows at once: the owner keys them
  // by uuid and gives each its own timer.
  const confirmDialog = useConfirm();
  const countVideos = useVideosOnLogs(viewerIsOwner);
  // Covers the CONFIRM window only (swipe-commit → dialog resolution): a second
  // swipe there would stack a second dialog. The modal itself blocks touches on
  // both platforms; this flag makes single-flight true by construction rather
  // than by dialog behaviour.
  const deleteFlowActiveRef = useRef(false);
  // The guarded core, shared by direct deletes, chooser picks and the chooser's
  // Delete all: confirm dialog, then DELETE_TICK per entry. Callers own the
  // single-flight flag transitions into this function; it owns them out.
  const startGuardedDelete = useCallback(
    (entries: readonly AscentFeedItem[], method: EntryGestureMethod, viaChooser = false) => {
      const originScope = getDeleteScope();
      const targetUuids = entries.map((entry) => entry.uuid);
      const runGuardedDelete = async () => {
        const confirmed = await askToDeleteLogs(entries, countVideos, confirmDialog, t);
        deleteFlowActiveRef.current = false;
        if (!confirmed) {
          return;
        }
        scheduleDelete({
          originScope,
          uuids: targetUuids,
          withVideos: confirmed.withVideos,
          method,
          viaChooser,
          onSuccess: (deletedUuid) => {
            // Sequential-delete flow: prune the committed entry from the
            // chooser's snapshot. Entries still in their Undo window are
            // already filtered out of the sheet by visibleChooserEntries.
            if (viaChooser) {
              setChooser((current) => {
                if (!current) {
                  return current;
                }
                const remainingEntries = current.entries.filter((chooserEntry) => chooserEntry.uuid !== deletedUuid);
                return remainingEntries.length > 0 ? { ...current, entries: remainingEntries } : null;
              });
            }
          },
        });
      };
      // A rejected dialog promise (unmounted host, provider bug) is treated as
      // a decline: nothing was confirmed, so nothing is deleted — the safe
      // outcome for a destructive action. Never rethrow into the void.
      void runGuardedDelete().catch(() => {
        deleteFlowActiveRef.current = false;
      });
    },
    [scheduleDelete, getDeleteScope, countVideos, confirmDialog, t],
  );

  const handleDeleteRequest = useCallback(
    (ascent: AscentFeedItem, method: EntryGestureMethod) => {
      if (chooserOpenRef.current || deleteFlowActiveRef.current) {
        return;
      }
      const unit = ascent as LogbookGroupUnit;
      if (unit.groupItems && unit.groupItems.length > 1) {
        // The chooser is part of the delete flow: chooserOpenRef blocks
        // re-entry until it resolves; the flag flips on the actual pick.
        setChooser({ intent: 'delete', entries: unit.groupItems, method });
        return;
      }
      deleteFlowActiveRef.current = true;
      startGuardedDelete([ascent], method);
    },
    [startGuardedDelete],
  );

  // Chooser pick → route to the intent that opened it. Delete re-checks the
  // single-flight guards the direct path enforces at swipe time. For DELETE the
  // chooser stays mounted through the confirm + mutation: a climber clearing a
  // day's mislogs deletes sequentially without reopening the sheet — it prunes
  // the deleted entry on success (see startGuardedDelete) and only closes when
  // the group is empty or the sheet is dismissed.
  const handleChooserPick = useCallback(
    (entry: AscentFeedItem) => {
      const active = chooser;
      if (!active) {
        return;
      }
      if (active.intent === 'edit') {
        setChooser(null);
        openEditSheet(entry);
        return;
      }
      if (active.intent === 'social') {
        setChooser(null);
        onOpenSocial(entry);
        return;
      }
      if (deleteFlowActiveRef.current) {
        return;
      }
      deleteFlowActiveRef.current = true;
      startGuardedDelete([entry], active.method, true);
    },
    [chooser, openEditSheet, onOpenSocial, startGuardedDelete],
  );

  // The menu's Likes and comments. Each entry has its own, so a row that collapses several asks which one, unless
  // only one of them has any.
  const handleOpenSocial = useCallback(
    (ascent: AscentFeedItem) => {
      if (chooserOpenRef.current) {
        return;
      }
      const entries = (ascent as LogbookGroupUnit).groupItems ?? [ascent];
      const talkedAbout = entries.filter(({ uuid }) => {
        const { likes, comments } = socialOf([uuid]);
        return likes + comments > 0;
      });
      if (entries.length > 1 && talkedAbout.length !== 1) {
        setChooser({ intent: 'social', entries, method: 'a11y' });
        return;
      }
      onOpenSocial(talkedAbout[0] ?? ascent);
    },
    [onOpenSocial],
  );

  // Chooser Delete all → every entry still on the sheet, behind one confirm and
  // one Undo. The sheet closes itself once they are all pending.
  const handleChooserDeleteAll = useCallback(() => {
    if (!chooser || chooser.intent !== 'delete' || deleteFlowActiveRef.current) {
      return;
    }
    if (visibleChooserEntries.length === 0) {
      return;
    }
    deleteFlowActiveRef.current = true;
    startGuardedDelete(visibleChooserEntries, chooser.method, true);
  }, [chooser, visibleChooserEntries, startGuardedDelete]);

  // Long press → open the climb actions sheet. For the owner it carries an
  // "Edit entry" row wired back to the tick editor. No-op when the board can't
  // resolve (no frames / MoonBoard) — nothing to render in the actions sheet.
  const handleOpenActions = useCallback(
    (ascent: AscentFeedItem) => {
      // Fall back to the consensus grade so the climb menu has a grade even when
      // the climber didn't log a personal one (tickToClimb only reads difficultyName).
      const climb = tickToClimb({
        ...ascent,
        difficultyName: ascent.difficultyName ?? ascent.consensusDifficultyName,
      });
      const config = renderBoardToPlaylistConfig(ascent.boardType, ascent.layoutId, ascent.renderBoard);
      if (!climb || !config) {
        return;
      }
      return getClimbActions(
        climb,
        {
          boardName: config.boardName,
          layoutId: config.layoutId,
          sizeId: config.sizeId,
          setIds: config.setIds.join(','),
          angle: ascent.angle,
        },
        viewerIsOwner
          ? {
              onEditEntry: () => handleEdit(ascent, 'a11y'),
              logUuids: ((ascent as LogbookGroupUnit).groupItems ?? [ascent]).map(({ uuid }) => uuid),
            }
          : undefined,
      );
    },
    [getClimbActions, viewerIsOwner, handleEdit],
  );

  return {
    /** The owner's edit sheet: its ref, the entry it edits, and its close. */
    editSheetRef,
    editAscent,
    closeEditSheet,
    /** The open chooser, or null. Render it only while `chooserEmptied` is false. */
    chooser,
    chooserEmptied,
    /** The chooser's entries less those waiting out their Undo window. */
    visibleChooserEntries,
    closeChooser,
    handleChooserPick,
    handleChooserDeleteAll,
    handleEdit,
    handleDeleteRequest,
    handleOpenActions,
    handleOpenSocial,
  };
}
