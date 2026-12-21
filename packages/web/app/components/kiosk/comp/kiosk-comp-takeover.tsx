'use client';

// The comp takes the whole TV from the first category's start to the last
// podium. Drawn as a layer over the normal kiosk, which stays mounted
// underneath: when the comp ends or its stream drops, the board slots are
// already there and nothing reloads.

import React, { useMemo } from 'react';
import type { KioskTheme } from '@boardsesh/kiosk';
import type { BoardPresenceClimb } from '@boardsesh/shared-schema';
import type { BoardRouteIdentity } from '@/app/lib/types';
import { useKioskBoardPresence } from '../presence/use-kiosk-board-presence';
import type { CompWallClimb } from './comp-art-column';
import CompScreen from './comp-screen';
import { useKioskComp } from './kiosk-comp-feeds';
import type { KioskCompFeedEntry } from './kiosk-comp-subscription';
import { useCompScreenModel } from './use-comp-screen-model';
import styles from './kiosk-comp-takeover.module.css';

export type KioskCompBoard = {
  /** The presence channel, for what is lit during doors and breaks. */
  boardId: number;
  boardUuid: string;
  identity: BoardRouteIdentity;
};

export type KioskCompGym = { name: string; logoUrl: string | null };

function toWallClimb(climb: BoardPresenceClimb | null): CompWallClimb | null {
  if (climb === null || !climb.frames) {
    return null;
  }
  return {
    frames: climb.frames,
    name: climb.name ?? null,
    gradeLabel: climb.grade ?? null,
    angle: climb.angle ?? null,
    mirrored: climb.mirrored === true,
  };
}

function TakeoverScreen({
  board,
  entry,
  gym,
  theme,
}: {
  board: KioskCompBoard;
  entry: KioskCompFeedEntry;
  gym: KioskCompGym;
  theme: KioskTheme;
}) {
  const model = useCompScreenModel(entry);
  const presence = useKioskBoardPresence(board.boardId);
  const currentClimb = presence?.currentClimb ?? null;
  const wallClimb = useMemo(() => toWallClimb(currentClimb), [currentClimb]);
  if (model === null || model.kind === 'lead_up') {
    return null;
  }
  return (
    <div className={styles.takeover}>
      {/* No QR yet: there is no public comp page to send people to. */}
      <CompScreen model={model} gym={gym} board={board.identity} theme={theme} followUrl={null} wallClimb={wallClimb} />
    </div>
  );
}

export default function KioskCompTakeover({
  boards,
  gym,
  theme,
}: {
  boards: KioskCompBoard[];
  gym: KioskCompGym;
  theme: KioskTheme;
}) {
  const { display, entries } = useKioskComp();
  if (display.mode !== 'takeover') {
    return null;
  }
  const board = boards.find((candidate) => candidate.boardUuid === display.boardUuid);
  const entry = entries.get(display.boardUuid);
  if (board === undefined || entry === undefined) {
    return null;
  }
  return <TakeoverScreen board={board} entry={entry} gym={gym} theme={theme} />;
}
