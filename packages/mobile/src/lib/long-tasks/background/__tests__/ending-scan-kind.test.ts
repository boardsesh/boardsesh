import type { TaskRecord } from '@boardsesh/long-tasks';
import { expect, it, vi } from 'vitest';
import { scanRun } from '../../../attempts/scan-run';
import { endingScanKind } from '../ending-scan-kind';

vi.mock('../../../background-work/shared-work', () => ({
  scanWork: { isOnCard: () => false, onCardChange: () => () => {} },
}));

it('keeps a check off the card that an import went on with by itself', () => {
  const kind = endingScanKind(() => {});
  const record = { kind: 'ending-scan', state: { is: 'running' } } as TaskRecord;
  // A retry can be stopped while the archive is busy, before there is anything to put on the card.
  expect(kind.isMoving?.(record)).toBe(false);
  const tapped = scanRun.begin({ checked: 0, total: 2 });
  expect(kind.isMoving?.(record)).toBe(true);
  expect(kind.isMoving?.({ ...record, state: { is: 'paused', by: 'heat' } } as TaskRecord)).toBe(false);
  scanRun.end(tapped, { finished: false, checked: 0, likely: 0 });
  const byItself = scanRun.begin({ checked: 0, total: 2, isByItself: true });
  expect(kind.isMoving?.(record)).toBe(false);
  scanRun.end(byItself, { finished: false, checked: 0, likely: 0 });
});
