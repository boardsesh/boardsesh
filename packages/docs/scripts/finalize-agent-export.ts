import { resolve } from 'node:path';
import { pruneUnavailableGuideExports } from '../lib/agent-export';

await pruneUnavailableGuideExports(resolve('out'));
