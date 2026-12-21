/// <reference types="node" />

import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

// Deleting the virtual store later still ships the full fetch layer. Verify the
// image ancestry as well as the dependency check in the actual worker build.
it('keeps the lockfile-wide fetch outside the worker image layers', () => {
  const dockerfile = readFileSync(new URL('../../Dockerfile.worker', import.meta.url), 'utf8').replace(
    /^\s*#.*$/gm,
    '',
  );
  const stages = dockerfile.split(/^FROM /m).slice(1);
  const fetchStage = stages.find((stage) => stage.includes('pnpm fetch'));
  const workerStage = stages.at(-1);

  expect(fetchStage).toBeDefined();
  expect(workerStage).not.toContain('pnpm fetch');
  expect(fetchStage?.split(/\s/)[0]).toBe(workerStage?.split(/\s/)[0]);
  expect(workerStage).toContain('--mount=type=bind,from=fetch,source=/pnpm,target=/pnpm');
  expect(workerStage).not.toContain('COPY --from=fetch');
  expect(workerStage).toContain('pnpm install --frozen-lockfile --offline --filter boardsesh-backend...');
});
