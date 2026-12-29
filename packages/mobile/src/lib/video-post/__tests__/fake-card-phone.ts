// Made-up posts and runs for the tests of the card that keeps posts running.

import type { Upload } from '../background-card';
import type { PostView } from '../post-views';
import type { PostingNow } from '../posting-now';
import { CLIMB } from './fake-phone';

export const run = (change: Partial<PostingNow> = {}): PostingNow => ({
  line: 'posting',
  number: 1,
  total: 1,
  onTheirWay: 1,
  failed: 0,
  preparing: 0,
  waiting: 0,
  percent: null,
  ...change,
});
export const sending = (id: string, bytes: number, landed: number | null, kind = 'uploading') =>
  ({ id, bytes, landed, stage: { kind } }) as Upload;
export const upOn = (name: string) => ({ id: name, climb: { ...CLIMB, name } }) as unknown as PostView;
