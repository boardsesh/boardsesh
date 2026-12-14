import { describe, expect, it } from 'vitest';
import {
  hasLogbookImportPath,
  logbookImportCardBoard,
  type LogbookImportCardInput,
} from '../logbook-import-card-eligibility';

const READY: LogbookImportCardInput = {
  flagOn: true,
  viewerIsOwner: true,
  dismissed: false,
  credentials: [],
  moonBoard: { linked: false, import: null, importOpen: true },
  mainBoardType: 'kilter',
};

describe('logbookImportCardBoard', () => {
  it('offers the main board when nothing has been brought over', () => {
    expect(logbookImportCardBoard(READY)).toBe('kilter');
    expect(logbookImportCardBoard({ ...READY, mainBoardType: 'moonboard' })).toBe('moonboard');
  });

  it('stays hidden with the flag off', () => {
    expect(logbookImportCardBoard({ ...READY, flagOn: false })).toBeNull();
  });

  it('stays hidden on another climber’s profile', () => {
    expect(logbookImportCardBoard({ ...READY, viewerIsOwner: false })).toBeNull();
  });

  it('stays hidden once dismissed, and while the dismissal is unknown', () => {
    expect(logbookImportCardBoard({ ...READY, dismissed: true })).toBeNull();
    expect(logbookImportCardBoard({ ...READY, dismissed: undefined })).toBeNull();
  });

  it('stays hidden once any board account is linked, and while that is unknown', () => {
    expect(logbookImportCardBoard({ ...READY, credentials: [{ boardType: 'tension' }] })).toBeNull();
    expect(logbookImportCardBoard({ ...READY, credentials: undefined })).toBeNull();
  });

  it('stays hidden once MoonBoard is linked or imported, and while that is unknown', () => {
    expect(
      logbookImportCardBoard({ ...READY, moonBoard: { linked: true, import: null, importOpen: true } }),
    ).toBeNull();
    expect(
      logbookImportCardBoard({
        ...READY,
        moonBoard: { linked: false, import: { status: 'complete' }, importOpen: true },
      }),
    ).toBeNull();
    expect(logbookImportCardBoard({ ...READY, moonBoard: undefined })).toBeNull();
  });

  it('hides a MoonBoard offer while MoonBoard imports are closed, other boards unaffected', () => {
    const closed = { linked: false, import: null, importOpen: false };
    expect(logbookImportCardBoard({ ...READY, mainBoardType: 'moonboard', moonBoard: closed })).toBeNull();
    expect(logbookImportCardBoard({ ...READY, mainBoardType: 'kilter', moonBoard: closed })).toBe('kilter');
  });

  it.each(['woods', 'spray', null, undefined])('stays hidden for a main board with no import path: %s', (board) => {
    expect(logbookImportCardBoard({ ...READY, mainBoardType: board })).toBeNull();
  });
});

describe('hasLogbookImportPath', () => {
  it.each(['kilter', 'tension', 'decoy', 'touchstone', 'grasshopper', 'soill', 'moonboard'])('%s has one', (board) => {
    expect(hasLogbookImportPath(board)).toBe(true);
  });
});
