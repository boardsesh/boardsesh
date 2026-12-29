import { DEFAULT_THRESHOLD, type FrameRanking, type LightSignal } from '@boardsesh/active-holds';
import {
  getBoardCapabilities,
  getLayoutById,
  getMoonBoardGeometryByLayoutId,
  MOONBOARD_SIZE,
  parseClimbFrameHoldIds,
} from '@boardsesh/board-config';
import { HOLD_STATE_MAP, STATE_TO_PRIMARY_CODE } from '@boardsesh/board-constants/hold-states';
import type { HoldsFilter } from '@boardsesh/shared-schema';
import { isBoardDownloadedLocally } from '../../db/queries/board-download-status';
import { getClimbLocal } from '../../db/queries/get-climb-local';
import { litHoldCandidates, type LitCandidate } from '../../db/queries/lit-hold-candidates';
import { buildJoinAndWhere } from '../../db/queries/search-climbs-local';
import { mergeLitSides } from './lit-sides';
import type { LitHistory } from './lit-history';
import { supportsMoonFrame } from './moon-frame';
import { titleEnds, titlePhrases, titleScore } from './title-phrases';
import { isCurrentWall, localCatalogue, litMirrorMap, type LitHoldTarget } from './lit-targets';
import type { ClimbItem } from './which-climb-list';

export { listLitHoldTargets, litMirrorMap, mirrorLitHolds, type LitHoldTarget } from './lit-targets';

export type LitOrientation = 'both' | 'filmed' | 'mirrored';

export type LitHoldMatch = Extract<ClimbItem, { kind: 'climb' }> & {
  exact: boolean;
  /** Placements on this climb that the climber didn't mark in the video. */
  missingIds: number[];
  /** Model picks that this suggestion leaves out. */
  skippedIds: number[];
};

function positionsFor(target: LitHoldTarget): ReadonlySet<number> {
  const { boardName, layoutId, sizeId } = target.board.config;
  if (boardName !== 'moonboard') {
    return new Set(target.rows === null ? target.geometry.holdTargets.map(({ id }) => id) : []);
  }
  if (
    !target.rows ||
    sizeId !== MOONBOARD_SIZE.id ||
    !getLayoutById(layoutId) ||
    target.rows !== getMoonBoardGeometryByLayoutId(layoutId).numRows
  ) {
    return new Set();
  }
  return target.allowedIds;
}

/** A local hold search, with the closest five chosen before fetching full climb rows. */
export async function searchLitHolds(
  target: LitHoldTarget,
  holdIds: readonly number[],
  signals?: readonly LightSignal[],
  side: LitOrientation = 'filmed',
  history?: LitHistory,
): Promise<LitHoldMatch[]> {
  return searchPositions(target, holdIds, signals, side, history);
}

const MIN_FRAME_SUPPORT = 10;

/** Visual suggestions never become selected holds or exact matches. */
export async function searchMoonFrame(target: LitHoldTarget, frame: FrameRanking) {
  if (!supportsMoonFrame(target)) {
    return [];
  }
  const allowed = positionsFor(target);
  const { anchors, weights } = frame;
  const positions = Object.entries(weights);
  if (
    anchors.length < 2 ||
    anchors.length > 5 ||
    new Set(anchors).size !== anchors.length ||
    anchors.some((id) => !allowed.has(id) || !(weights[id] > 0)) ||
    positions.length > 24 ||
    positions.some(([id, weight]) => !allowed.has(Number(id)) || !(weight > 0 && weight <= 13)) ||
    positions.reduce((sum, [, weight]) => sum + weight, 0) < MIN_FRAME_SUPPORT
  ) {
    return [];
  }
  const matches = await searchPositions(target, [], undefined, 'filmed', undefined, frame);
  return matches.map(({ kind, board, key, climb }) => ({ kind, board, key, climb }));
}

/** A visible name is a suggestion, never a claim about marks or direction. */
export async function searchFrameTitle(target: LitHoldTarget, lines: readonly string[]) {
  const phrases = titlePhrases(lines);
  if (!phrases.length) {
    return null;
  }
  const [match] = await searchPositions(target, [], undefined, 'filmed', undefined, undefined, phrases);
  if (!match) {
    return null;
  }
  const { kind, board, key, climb } = match;
  return { kind, board, key, climb };
}

async function searchPositions(
  target: LitHoldTarget,
  holdIds: readonly number[],
  signals: readonly LightSignal[] | undefined,
  side: LitOrientation,
  history: LitHistory | undefined,
  frame?: FrameRanking,
  phrases?: ReturnType<typeof titlePhrases>,
): Promise<LitHoldMatch[]> {
  const { board } = target;
  const { boardName, layoutId, sizeId, angle } = board.config;
  const allowed = positionsFor(target);
  const selected = new Set(holdIds);
  const pair = selected.size === 2 && !!history?.size;
  if (
    (!phrases && !frame && !pair && selected.size < 3) ||
    [...selected].some((id) => !Number.isSafeInteger(id) || !allowed.has(id))
  ) {
    return [];
  }
  const catalogue = await localCatalogue(target.generation);
  if (
    !catalogue ||
    !(await isBoardDownloadedLocally(catalogue.db, { boardType: boardName, layoutId, sizeId })) ||
    !(await isCurrentWall(catalogue, target)) ||
    !catalogue.isCurrent()
  ) {
    return [];
  }
  const { db, viewerId } = catalogue;
  // Only an untouched scan can relax its picks. Taps and board-map
  // searches keep the exact filter, including picks beyond the first eight.
  const canRank =
    signals &&
    signals.length >= (pair ? 2 : 3) &&
    new Set(signals.map(({ holdId }) => holdId)).size === signals.length &&
    signals
      .slice(0, pair ? 2 : 3)
      .every(({ holdId, score }) => selected.has(holdId) && score >= (pair ? DEFAULT_THRESHOLD : 0.05)) &&
    signals.every(({ holdId, score }) => allowed.has(holdId) && score > 0 && score <= 1);
  const evidence = canRank ? signals : undefined;
  if (pair && !evidence) {
    return [];
  }
  const bonuses =
    history?.size && evidence ? new Map([...history].map(([uuid, hint]) => [uuid, hint.bonus])) : undefined;
  const angleBound = getBoardCapabilities(boardName).angleBoundClimbs;
  // MoonBoard also has live-only roles. On other boards keep every product's
  // valid roles, e.g. both Original and Homewall use the Kilter catalogue.
  const roles = (
    boardName === 'moonboard' ? Object.values(STATE_TO_PRIMARY_CODE.moonboard) : Object.keys(HOLD_STATE_MAP[boardName])
  ).map(String);
  async function read(marked: ReadonlySet<number>, installed: ReadonlySet<number>, lights?: readonly LightSignal[]) {
    const holdsFilter: HoldsFilter = {};
    if (!lights) {
      for (const id of [...marked].slice(0, 8)) {
        holdsFilter[id] = { ANY: 'include' };
      }
    }
    const filters = buildJoinAndWhere(
      { ...board.config, boulders: true, holdsFilter, crossAngleStats: angleBound },
      viewerId,
    );
    function candidates(shortlist?: ReadonlyMap<string, number>) {
      const { sql, params } = litHoldCandidates(
        filters,
        marked,
        installed,
        roles,
        { boardName, angleBound, frame, title: phrases && titleEnds(phrases) },
        lights,
        shortlist,
      );
      return db.getAllAsync<LitCandidate>(sql, params);
    }
    // Include the normal top five in the ranking even if the climber logged another climb.
    // A pair alone must never reach the unrestricted query.
    const regular = pair ? [] : await candidates();
    if (phrases) {
      let best: LitCandidate | undefined;
      let highest = 0;
      for (const candidate of regular) {
        const score = titleScore(phrases, candidate.name ?? '');
        if (score > highest) {
          best = candidate;
          highest = score;
        }
      }
      return best ? [best] : [];
    }
    if (!bonuses || !catalogue?.isCurrent()) {
      return regular;
    }
    const contextual = await candidates(bonuses);
    return [...regular, ...contextual];
  }

  const asFilmed = side === 'mirrored' ? [] : await read(selected, allowed, evidence);
  if (!catalogue.isCurrent()) {
    return [];
  }
  const mirror = side === 'mirrored' || (side === 'both' && evidence) ? litMirrorMap(target) : null;
  let mirrored: LitCandidate[] = [];
  if (mirror && [...selected].every((id) => mirror.has(id))) {
    const picks = new Set([...selected].map((id) => mirror.get(id)!));
    const reflected = evidence?.flatMap(({ holdId, score }) => {
      const partner = mirror.get(holdId);
      return partner === undefined ? [] : [{ holdId: partner, score }];
    });
    // Exclude climbs with unmappable extra holds before applying the SQL limit.
    mirrored = await read(picks, new Set(mirror.keys()), reflected);
  }
  const candidates = mergeLitSides(asFilmed, mirrored);
  const matches: LitHoldMatch[] = [];
  for (const { uuid, frames, setAngle, reflected, name } of candidates) {
    if (!catalogue.isCurrent()) {
      return [];
    }
    // A Woods climb can only be climbed at its set angle. A spray wall also
    // has one fixed angle, even if its board card fell out of the saved list.
    const matchAngle = angleBound || boardName === 'spray' ? (setAngle ?? angle) : angle;
    const climb = await getClimbLocal(db, { boardName, layoutId, angle: matchAngle, climbUuid: uuid, viewerId });
    // A sync may change the climb between the ranking and detail reads.
    if (!climb || climb.frames !== frames || climb.is_draft || climb.is_hidden || (phrases && climb.name !== name)) {
      continue;
    }
    const catalogueIds = parseClimbFrameHoldIds(frames);
    const positions = new Set(reflected && mirror ? [...catalogueIds].map((id) => mirror.get(id)!) : catalogueIds);
    if (frame && !matches.length) {
      // Popularity can break a tie, but cannot qualify a weak frame.
      const support = [...positions].reduce((sum, id) => sum + (frame.weights[id] ?? 0), 0);
      if (support < MIN_FRAME_SUPPORT) {
        return [];
      }
    }
    const missingIds = [...positions].filter((id) => !selected.has(id));
    const skippedIds = [...selected].filter((id) => !positions.has(id));
    const atAngle = matchAngle === angle ? board : { ...board, config: { ...board.config, angle: matchAngle } };
    matches.push({
      kind: 'climb',
      key: `climb:${board.key}:${uuid}`,
      board: reflected ? { ...atAngle, isMirror: true } : atAngle,
      climb,
      exact: missingIds.length === 0 && skippedIds.length === 0,
      skippedIds,
      missingIds,
    });
    if (frame && matches.length === 3) {
      break;
    }
  }
  return (await isCurrentWall(catalogue, target)) && catalogue.isCurrent() ? matches : [];
}
