import { describe, expect, it } from 'vite-plus/test';
import type { LogbookImportStatus } from '@boardsesh/graphql/operations';
import {
  currentStep,
  initialFlow,
  listIntroFor,
  logbookImportFlowReducer,
  orderListRows,
  pillForState,
  startedPillFor,
  statusForRow,
  tapForRow,
} from '../logbook-import-model';

function row(boardType: string, state: LogbookImportStatus['state'], ticksAdded = 0): LogbookImportStatus {
  return {
    boardType,
    state,
    ticksAdded,
    startedAt: null,
    finishedAt: null,
    arrivalSeenAt: null,
  } as LogbookImportStatus;
}

describe('orderListRows', () => {
  it('keeps the default order without a main board', () => {
    expect(orderListRows(null)).toEqual(['kilter', 'moonboard', 'tension', 'other']);
    expect(orderListRows('spray')).toEqual(['kilter', 'moonboard', 'tension', 'other']);
  });

  it('puts the main board first', () => {
    expect(orderListRows('tension')).toEqual(['tension', 'kilter', 'moonboard', 'other']);
    expect(orderListRows('moonboard')).toEqual(['moonboard', 'kilter', 'tension', 'other']);
  });

  it('puts "Other Aurora boards" first for a smaller Aurora brand', () => {
    expect(orderListRows('decoy')).toEqual(['other', 'kilter', 'moonboard', 'tension']);
  });
});

describe('pillForState', () => {
  it('maps each server state to its pill', () => {
    expect(pillForState('QUEUED', 0)).toEqual({ kind: 'queued' });
    expect(pillForState('COPYING', 0)).toEqual({ kind: 'copying' });
    expect(pillForState('DONE', 214)).toEqual({ kind: 'done', ticksAdded: 214 });
    expect(pillForState('FAILED', 0)).toEqual({ kind: 'sign-in-again' });
    expect(pillForState('NEEDS_RELINK', 3)).toEqual({ kind: 'sign-in-again' });
    expect(pillForState('NOT_LINKED', 0)).toBeNull();
  });
});

describe('statusForRow', () => {
  it('is null for a row nobody started', () => {
    expect(statusForRow('kilter', [row('tension', 'DONE', 5)])).toBeNull();
    expect(statusForRow('kilter', undefined)).toBeNull();
  });

  it('shows the most pressing brand under "Other Aurora boards"', () => {
    const imports = [row('decoy', 'DONE', 12), row('soill', 'COPYING'), row('touchstone', 'FAILED')];
    expect(statusForRow('other', imports)).toEqual({ brand: 'soill', pill: { kind: 'copying' } });
    expect(statusForRow('other', [row('decoy', 'DONE', 12), row('touchstone', 'FAILED')])).toEqual({
      brand: 'touchstone',
      pill: { kind: 'sign-in-again' },
    });
  });
});

describe('listIntroFor', () => {
  it('reads fresh, under way, then done', () => {
    expect(listIntroFor(undefined)).toBe('fresh');
    expect(listIntroFor([row('kilter', 'NOT_LINKED')])).toBe('fresh');
    expect(listIntroFor([row('kilter', 'DONE', 4), row('moonboard', 'QUEUED')])).toBe('under-way');
    expect(listIntroFor([row('kilter', 'DONE', 4)])).toBe('done');
  });
});

describe('tapForRow', () => {
  it('asks Kilter climbers which app first', () => {
    expect(tapForRow('kilter', undefined)).toEqual({ kind: 'step', step: { kind: 'kilter-fork' } });
  });

  it('skips the Kilter fork when the saved login needs signing in again', () => {
    expect(tapForRow('kilter', [row('kilter', 'NEEDS_RELINK')])).toEqual({
      kind: 'step',
      step: { kind: 'sign-in', brand: 'kilter' },
    });
  });

  it('opens the arrival for a board that is in', () => {
    expect(tapForRow('tension', [row('tension', 'DONE', 9)])).toEqual({ kind: 'arrival', brand: 'tension' });
  });

  it('opens sign-in for MoonBoard and Tension', () => {
    expect(tapForRow('moonboard', undefined)).toEqual({ kind: 'step', step: { kind: 'sign-in', brand: 'moonboard' } });
    expect(tapForRow('tension', [row('tension', 'COPYING')])).toEqual({
      kind: 'step',
      step: { kind: 'sign-in', brand: 'tension' },
    });
  });

  it('opens the sub-list for "Other Aurora boards"', () => {
    expect(tapForRow('other', [row('decoy', 'DONE', 3)])).toEqual({ kind: 'step', step: { kind: 'other-boards' } });
  });
});

describe('flow', () => {
  it('opens the list for a missing or unknown board', () => {
    expect(initialFlow(undefined).steps).toEqual([{ kind: 'list' }]);
    expect(initialFlow('spray').steps).toEqual([{ kind: 'list' }]);
  });

  it('deep links to a brand with the list under it', () => {
    expect(initialFlow('kilter').steps).toEqual([{ kind: 'list' }, { kind: 'kilter-fork' }]);
    expect(initialFlow('soill').steps).toEqual([
      { kind: 'list' },
      { kind: 'other-boards' },
      { kind: 'sign-in', brand: 'soill' },
    ]);
  });

  it('opens the "Other Aurora boards" sub-list for `other`', () => {
    expect(initialFlow('other').steps).toEqual([{ kind: 'list' }, { kind: 'other-boards' }]);
  });

  it('pushes, pops and never pops the list', () => {
    let flow = initialFlow(undefined);
    flow = logbookImportFlowReducer(flow, { type: 'open', step: { kind: 'kilter-fork' } });
    flow = logbookImportFlowReducer(flow, { type: 'open', step: { kind: 'file', brand: 'kilter' } });
    expect(currentStep(flow)).toEqual({ kind: 'file', brand: 'kilter' });
    flow = logbookImportFlowReducer(flow, { type: 'back' });
    flow = logbookImportFlowReducer(flow, { type: 'back' });
    expect(logbookImportFlowReducer(flow, { type: 'back' })).toBe(flow);
    expect(currentStep(flow)).toEqual({ kind: 'list' });
  });

  it('replaces the stack with the list and "on their way" once a copy starts', () => {
    const flow = logbookImportFlowReducer(initialFlow('tension'), { type: 'started', brand: 'tension' });
    expect(flow.steps).toEqual([{ kind: 'list' }, { kind: 'on-their-way', brand: 'tension' }]);
    expect(logbookImportFlowReducer(flow, { type: 'add-another' }).steps).toEqual([{ kind: 'list' }]);
  });
});

describe('startedPillFor', () => {
  it('guesses before the server answers: MoonBoard waits in line', () => {
    expect(startedPillFor('moonboard', undefined)).toEqual({ kind: 'queued' });
    expect(startedPillFor('tension', undefined)).toEqual({ kind: 'copying' });
  });

  it('follows the server once it has a row', () => {
    expect(startedPillFor('moonboard', [row('moonboard', 'COPYING')])).toEqual({ kind: 'copying' });
  });
});
