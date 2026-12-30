import { describe, expect, it } from 'vitest';
import { SHARED_EVENTS } from '../events';
import {
  VIDEO_IMPORT_EVENTS,
  videoHoldSearchUsed,
  videoImportAbandoned,
  videoImportChecked,
  videoImportPicked,
  videoImportStarted,
  videoImportStepReached,
  videoImportTrims,
  videoImportUndone,
  videoPostConfirmed,
  videoSharedOut,
  videoSortSaved,
} from '../video-import-events';

describe('video import events', () => {
  it('names the steps', () => {
    expect(Object.values(VIDEO_IMPORT_EVENTS)).toEqual([
      'Video Import Started',
      'Video Import Picked',
      'Video Sort Saved',
      'Video Import Step',
      'Video Post Confirmed',
      'Video Shared Out',
      'Video Hold Search Used',
    ]);
  });

  it('sends closed values and buckets', () => {
    expect(videoImportStarted('logbook').properties).toEqual({ surface: 'logbook' });
    expect(videoImportPicked({ count: 8, access: 'limited' }).properties).toEqual({
      count_bucket: '6-20',
      access: 'limited',
    });
    expect(videoSortSaved({ saved: 4, left: 0, matched: 2 }).properties).toEqual({
      saved_bucket: '2-5',
      left_bucket: '0',
      matched_share_bucket: '>=50',
    });
    expect(videoPostConfirmed({ count: 1, surface: 'climb' }).properties).toEqual({
      count_bucket: '1',
      surface: 'climb',
    });
    expect(videoSharedOut('reels').properties).toEqual({ target: 'reels' });
    expect(videoHoldSearchUsed({ holds: 5, results: 0, isPicked: false }).properties).toEqual({
      hold_bucket: '2-5',
      result_bucket: '0',
      climb_picked: false,
    });
  });

  it('counts what happens on the screens of the import under one name', () => {
    const steps = [
      videoImportStepReached('check'),
      videoImportAbandoned(3),
      videoImportChecked({ from: 'leftover', answered: 7, skipped: 1, removed: 0, takenBack: 2 }),
      videoImportTrims({ applied: 4, undone: 1 }),
    ];
    expect(new Set(steps.map(({ name }) => name))).toEqual(new Set(['Video Import Step']));
    expect(steps.map(({ properties }) => properties)).toEqual([
      { step: 'check' },
      { step: 'abandoned', left_bucket: '2-5' },
      {
        step: 'checked',
        from: 'leftover',
        answered_bucket: '6-20',
        skipped_bucket: '1',
        removed_bucket: '0',
        taken_back_bucket: '2-5',
      },
      { step: 'trims', applied_bucket: '2-5', undone_bucket: '1' },
    ]);
  });

  it('says every reason why Undo refused, once and in one order', () => {
    const undone = videoImportUndone({ scope: 'all', undone: 6, refused: ['posted', 'edited', 'posted'] });
    expect(undone.properties).toEqual({ step: 'undo', scope: 'all', count_bucket: '6-20', refused: 'edited,posted' });
    expect(videoImportUndone({ scope: 'answer', undone: 1, refused: [] }).properties.refused).toBe('none');
  });

  it('buckets at the edges', () => {
    const counts = [1, 2, 5, 6, 20, 21].map((count) => videoImportPicked({ count, access: 'all' }));
    expect(counts.map(({ properties }) => properties.count_bucket)).toEqual(['1', '2-5', '2-5', '6-20', '6-20', '21+']);
    const shares = [0, 1, 5, 9, 10].map((matched) => videoSortSaved({ saved: 10, left: 1, matched }));
    expect(shares.map(({ properties }) => properties.matched_share_bucket)).toEqual([
      '0',
      '<50',
      '>=50',
      '>=50',
      '100',
    ]);
  });

  it('stays out of the events www shares', () => {
    const shared: string[] = Object.values(SHARED_EVENTS);
    expect(Object.values(VIDEO_IMPORT_EVENTS).filter((name) => shared.includes(name))).toEqual([]);
  });
});
