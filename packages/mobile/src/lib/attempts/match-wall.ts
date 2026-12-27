import { boardSupportsMirroring } from '@boardsesh/board-config';
import { BOARD_HISTORY_WINDOW_MS, boardHistoryExpiresAt, isSupportedBoardClimb } from '@boardsesh/board-presence-react';
import { resolveBoardPresenceAngle } from '@boardsesh/board-presence-react/presentation';
import type { BoardPresenceClimb, UserBoard } from '@boardsesh/shared-schema';
import type { WallDisplay } from './match-clips';
import { readProject, validTimestamp } from './types';

export const wallRetentionMs = BOARD_HISTORY_WINDOW_MS;

type Board = Pick<UserBoard, 'boardId' | 'uuid' | 'boardType' | 'layoutId' | 'angle'>;
type Binding = { boardId: number | null; boardUuid?: string | null };

export function isBoundWall(board: Board, binding: Binding) {
  // A cold-start active board has no numeric ID until it is reauthorized.
  return (
    binding.boardId != null &&
    (board.boardId != null || !!binding.boardUuid) &&
    (board.boardId == null || binding.boardId === board.boardId) &&
    (!binding.boardUuid || binding.boardUuid === board.uuid)
  );
}

/** Project only the fields needed for matching. Never keep profiles, artwork or the wall's session. */
export function readWallDisplays(board: Board, history: readonly BoardPresenceClimb[], now: number): WallDisplay[] {
  const displays: WallDisplay[] = [];
  for (const entry of history) {
    try {
      const expiresAt = boardHistoryExpiresAt(entry.sentAt);
      if (expiresAt == null || !isSupportedBoardClimb(entry)) {
        continue;
      }
      const wallAt = expiresAt - wallRetentionMs - 1;
      if (!validTimestamp(wallAt) || wallAt > now + 60_000 || now - wallAt > wallRetentionMs) {
        continue;
      }
      const angleKnown = entry.source !== 'aurora' && entry.angle != null;
      const project = readProject({
        boardName: board.boardType,
        climbUuid: entry.climbUuid,
        climbName: entry.name ?? '',
        layoutId: board.layoutId,
        angle: resolveBoardPresenceAngle(entry, board.angle),
        isMirror: entry.mirrored ?? false,
        sessionId: null,
        tickUuid: null,
      });
      displays.push({
        wallUuid: board.uuid,
        project,
        wallAt,
        mirrorKnown: entry.mirrored != null || !boardSupportsMirroring(board.boardType, board.layoutId),
        angleKnown,
      });
    } catch {
      // A malformed display cannot anchor a recording.
    }
  }
  return displays;
}

// Board presence must not be written to disk. A bounded in-process snapshot
// survives walking away from the wall, and retires with this login's Archive.
class WallSnapshot {
  private listeners = new Set<() => void>();
  private entries: readonly WallDisplay[] = [];

  read = () => this.entries;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  forget(wallUuid: string) {
    const remaining = this.entries.filter((entry) => entry.wallUuid !== wallUuid);
    if (remaining.length !== this.entries.length) {
      this.entries = remaining;
      this.listeners.forEach((listener) => listener());
    }
  }

  add(displays: readonly WallDisplay[], now: number) {
    const distinct = new Map<string, WallDisplay>();
    for (const entry of [...this.entries, ...displays]) {
      if (now - entry.wallAt <= wallRetentionMs) {
        const key = JSON.stringify([entry.wallUuid, entry.wallAt, entry.project.climbUuid]);
        const previous = distinct.get(key);
        // Redaction wins even if the feed replays an older live event. Carry
        // forward only orientation fields absent from a durable backfill.
        if (!previous) {
          distinct.set(key, entry);
          continue;
        }
        distinct.set(key, {
          ...entry,
          angleKnown: entry.angleKnown || previous.angleKnown,
          mirrorKnown: entry.mirrorKnown || previous.mirrorKnown,
          project: {
            ...entry.project,
            climbName: previous.project.climbName && entry.project.climbName,
            isMirror: entry.mirrorKnown ? entry.project.isMirror : previous.project.isMirror,
            angle: entry.angleKnown ? entry.project.angle : previous.project.angle,
          },
        });
      }
    }
    this.entries = [...distinct.values()].sort((left, right) => right.wallAt - left.wallAt).slice(0, 200);
    this.listeners.forEach((listener) => listener());
  }
}

const snapshots = new WeakMap<object, WallSnapshot>();
/** One per login: the archive, or whatever stands in for it on a phone that has none. */
export function wallSnapshot(login: object) {
  const previous = snapshots.get(login);
  if (previous) {
    return previous;
  }
  const snapshot = new WallSnapshot();
  snapshots.set(login, snapshot);
  return snapshot;
}
