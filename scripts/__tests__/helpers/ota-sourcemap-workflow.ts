import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { expect } from 'vitest';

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
