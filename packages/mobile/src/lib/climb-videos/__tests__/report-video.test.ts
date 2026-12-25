import { describe, expect, it } from 'vitest';
import { deleteDay } from '../delete-day';
import { noteProblem } from '../../user-reports/note-problem';
import { REPORT_REASONS, reportTrouble } from '../report-video';

const refused = (code: string) =>
  Object.assign(new Error(code), {
    response: { status: 200, errors: [{ message: code, extensions: { code } }] },
  });

describe('a report on a video', () => {
  it('needs a note for something else, and only for that', () => {
    expect(REPORT_REASONS.filter((reason) => noteProblem(reason, '') !== null)).toEqual(['OTHER']);
    expect(noteProblem('OTHER', '   too short')).not.toBeNull();
    expect(noteProblem('OTHER', 'It shows the door code.')).toBeNull();
  });

  it.each([
    ['is gone already', refused('CLIMB_VIDEO_UNAVAILABLE'), 'gone'],
    ['was one too many at once', refused('RATE_LIMITED'), 'busy'],
    ['met a server in trouble', refused('INTERNAL_SERVER_ERROR'), 'failed'],
    ['had no signal', new TypeError('Network request failed'), 'failed'],
  ])('knows when it %s', (_name, error, trouble) => expect(reportTrouble(error)).toBe(trouble));
});

describe('the day a taken-down video is deleted', () => {
  const until = '2027-01-23T12:00:00.000Z';

  it('is said in the climber’s own language', () => {
    const now = Date.parse('2026-12-24T12:00:00.000Z');
    expect(deleteDay(until, 'en-US', now)).toBe('January 23');
    expect(deleteDay(until, 'de', now)).toBe('23. Januar');
  });

  it('is not said once it has passed, or when it makes no sense', () => {
    expect(deleteDay(until, 'en-US', Date.parse(until))).toBeNull();
    expect(deleteDay('soon', 'en-US', 0)).toBeNull();
  });
});
