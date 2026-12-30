import { describe, expect, it } from 'vitest';
import { SHARED_EVENTS } from '../events';
import {
  VIDEO_IMPORT_EVENTS,
  videoHoldSearchUsed,
  videoImportAbandoned,
  videoImportEnded,
  videoImportPicked,
  videoImportStarted,
  videoImportStepReached,
  videoImportUndone,
  videoPostConfirmed,
  videoSharedOut,
} from '../video-import-events';

describe('video import events', () => {
  it('names the steps', () => {
    expect(Object.values(VIDEO_IMPORT_EVENTS)).toEqual([
      'Video Import Started',
      'Video Import Picked',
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
    expect(videoImportStepReached('check').properties).toEqual({ step: 'check' });
    expect(videoImportEnded({ result: 'needs-look', filed: 9, needsLook: 3 }).properties).toEqual({
      step: 'ended',
      result: 'needs-look',
      filed_bucket: '6-20',
      needs_look_bucket: '2-5',
    });
    expect(videoImportUndone({ scope: 'one', undone: 0, refused: 'posted' }).properties).toEqual({
      step: 'undo',
      scope: 'one',
      count_bucket: '0',
      refused: 'posted',
    });
    expect(videoImportUndone({ scope: 'all', undone: 7, refused: null }).properties).toMatchObject({ refused: 'none' });
    expect(videoImportAbandoned(2).properties).toEqual({ step: 'abandoned', left_bucket: '2-5' });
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

  it('buckets at the edges', () => {
    const counts = [1, 2, 5, 6, 20, 21].map((count) => videoImportPicked({ count, access: 'all' }));
    expect(counts.map(({ properties }) => properties.count_bucket)).toEqual(['1', '2-5', '2-5', '6-20', '6-20', '21+']);
  });

  it('stays out of the events www shares', () => {
    const shared: string[] = Object.values(SHARED_EVENTS);
    expect(Object.values(VIDEO_IMPORT_EVENTS).filter((name) => shared.includes(name))).toEqual([]);
  });
});
