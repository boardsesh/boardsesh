import { describe, expect, it } from 'vitest';
import { SHARED_EVENTS } from '../events';
import {
  VIDEO_IMPORT_EVENTS,
  videoHoldSearchUsed,
  videoImportPicked,
  videoImportStarted,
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
