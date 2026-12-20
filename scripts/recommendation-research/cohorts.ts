/** Export all current generated-playlist cohorts using production metadata. */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getSizeFullnessTiers } from '../../packages/board-constants/src/size-comparison';
import { COHORTS, cohortTarget } from '../../packages/db/src/jobs/cohort-playlists';

export type ResearchCohort = {
  board_type: string;
  layout_id: number;
  size_id: number;
  angle: number;
  set_ids: number[] | null;
  shorter_size_ids: number[];
  narrower_size_ids: number[];
  set_angle_only: boolean;
  variants: string[];
};

/**
 * Keep size/set compatibility and fullness tiers identical to the refresh job.
 */
export function buildResearchCohorts(): ResearchCohort[] {
  return COHORTS.map((cohort) => {
    const target = cohortTarget(cohort);
    const tiers = getSizeFullnessTiers(cohort.boardType, cohort.sizeId);
    return {
      board_type: target.boardType,
      layout_id: target.layoutId,
      size_id: target.sizeId,
      angle: target.angle,
      set_ids: target.setIds,
      shorter_size_ids: tiers.shorterSizeIds,
      narrower_size_ids: tiers.narrowerSameHeightSizeIds,
      set_angle_only: target.setAngleOnly === true,
      variants: [...cohort.variants],
    };
  });
}

async function main(): Promise<void> {
  const argumentsAfterScript = process.argv.slice(2);
  if (argumentsAfterScript.length > 1 || argumentsAfterScript[0]?.startsWith('-')) {
    throw new Error('Usage: vp exec node --import tsx scripts/recommendation-research/cohorts.ts [output.json]');
  }
  const outputPath = resolve(argumentsAfterScript[0] ?? '.boardsesh/research-private/cohorts.json');
  const cohorts = buildResearchCohorts();
  const serialized = JSON.stringify(cohorts, null, 2) + '\n';
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, serialized, { mode: 0o600 });
  console.log(`Wrote ${cohorts.length} production cohort configurations to ${outputPath}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Could not export recommendation research cohorts.');
    process.exitCode = 1;
  });
}
