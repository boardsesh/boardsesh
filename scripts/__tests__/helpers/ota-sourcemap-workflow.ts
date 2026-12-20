import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { expect } from 'vitest';
import {
  SOURCE_MAP_UPLOAD_ATTEMPT_TIMEOUT_MS,
  SOURCE_MAP_UPLOAD_RETRY_DELAYS_MS,
} from '../../mobile-upload-sourcemaps';

const delays = SOURCE_MAP_UPLOAD_RETRY_DELAYS_MS;
const uploadBudgetMs =
  (delays.length + 1) * SOURCE_MAP_UPLOAD_ATTEMPT_TIMEOUT_MS +
  delays.reduce<number>((total, delay) => total + delay, 0);
export const dualUploadMinutes = 2 * Math.ceil(uploadBudgetMs / 60_000);

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
function readRepositoryFile(relativePath: string): string {
  return readFileSync(resolve(REPO_ROOT, relativePath), 'utf8');
}

function workflowStep(workflow: string, name: string): string {
  const stepStart = workflow.indexOf(`      - name: ${name}`);
  expect(stepStart, `Missing workflow step: ${name}`).toBeGreaterThanOrEqual(0);
  const nextStep = workflow.indexOf('\n      - ', stepStart + 1);
  return workflow.slice(stepStart, nextStep === -1 ? undefined : nextStep);
}

export { readRepositoryFile, workflowStep };
