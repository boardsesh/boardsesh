import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

interface WorkflowStep {
  id?: string;
  if?: string;
  run?: string;
  env?: Record<string, string>;
  with?: Record<string, unknown>;
  'continue-on-error'?: boolean;
}
interface WorkflowJob {
  needs?: string[];
  if?: string;
  env?: Record<string, string>;
  'runs-on': string;
  'timeout-minutes'?: number;
  'continue-on-error'?: boolean;
  strategy?: unknown;
  services?: Record<
    string,
    {
      image: string;
      env: Record<string, string>;
      ports: string[];
      options?: string;
    }
  >;
  steps: WorkflowStep[];
}
export const workflow = parse(readFileSync('.github/workflows/ci.yml', 'utf8')) as {
  jobs: Record<string, WorkflowJob>;
};
