// The only file of the wizard that reads what the pipeline filed. A field that changes there changes here.

import { importPipeline } from '../import-pipeline/pipeline';
import type { CheckText } from '../check-questions/types';
import type { Attempt, AttemptProject } from '../types';

type PipelineVideo = Awaited<ReturnType<typeof importPipeline.filedForYou>>[number];

export type FiledItem = {
  id: string;
  project: AttemptProject;
  outcome: Attempt['outcome'];
  reason: CheckText;
  /** A later look at the video disagrees with what it was filed as. */
  isDoubted: boolean;
  /** What was seen. */
  doubtReason: CheckText | null;
  /** How long the part is that it was cut to. Null when all of it is there. */
  trimmedMs: number | null;
};
export type RefusalKey = 'posted' | 'posting' | 'edited' | 'deleted' | 'stored' | 'notFiled' | 'failed';
export type Undone = { count: number; refused: readonly RefusalKey[] };

const refusalKeys: Readonly<Record<string, RefusalKey>> = {
  posted: 'posted',
  posting: 'posting',
  edited: 'edited',
  deleted: 'deleted',
  stored: 'stored',
  'not-filed': 'notFiled',
};
/** A reason that this version has no words for is still a refusal. */
export const refusalKey = (reason: string): RefusalKey =>
  Object.hasOwn(refusalKeys, reason) ? refusalKeys[reason] : 'failed';

export function filedItem({ id, project, outcome, reason, doubt, doubtReason, trimmedMs }: PipelineVideo): FiledItem {
  return { id, project, outcome, reason, isDoubted: doubt, doubtReason, trimmedMs };
}

export const readFiled = async (): Promise<FiledItem[]> => (await importPipeline.filedForYou()).map(filedItem);

export async function undoOne(id: string): Promise<Undone> {
  const result = await importPipeline.undo(id);
  return result.isUndone ? { count: 1, refused: [] } : { count: 0, refused: [refusalKey(result.reason)] };
}

/** All of the video again. It stays on its climb. */
export async function undoTrimOf(id: string): Promise<Undone> {
  const result = await importPipeline.undoTrim(id);
  return result.isUndone ? { count: 1, refused: [] } : { count: 0, refused: [refusalKey(result.reason)] };
}

export async function undoEverything(): Promise<Undone> {
  const { undone, refused } = await importPipeline.undoAll();
  return { count: undone.length, refused: refused.map(({ reason }) => refusalKey(reason)) };
}
