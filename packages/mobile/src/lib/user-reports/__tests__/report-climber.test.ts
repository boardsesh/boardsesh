import { buildSchema, isEnumType } from 'graphql';
import { describe, expect, it } from 'vitest';
import { typeDefs } from '@boardsesh/shared-schema';
import { noteProblem } from '../note-problem';
import { CLIMBER_REPORT_REASONS, climberReportTrouble } from '../report-climber';

const refused = (code: string) =>
  Object.assign(new Error(code), {
    response: { status: 200, errors: [{ message: code, extensions: { code } }] },
  });

describe('a report on a climber', () => {
  it('has the reasons of the server, in its order', () => {
    const reasons = buildSchema(typeDefs.join('\n')).getType('ClimberReportReason');
    expect(isEnumType(reasons) && reasons.getValues().map(({ name }) => name)).toEqual([...CLIMBER_REPORT_REASONS]);
  });

  it('needs a note for something else, and only for that', () => {
    expect(CLIMBER_REPORT_REASONS.filter((reason) => noteProblem(reason, '') !== null)).toEqual(['OTHER']);
  });

  it.each([
    ['is about somebody who is gone, or who blocks them', refused('NOT_FOUND'), 'gone'],
    ['was one too many', refused('RATE_LIMITED'), 'busy'],
    ['met a server that does not know it yet', refused('GRAPHQL_VALIDATION_FAILED'), 'failed'],
    ['had no signal', new TypeError('Network request failed'), 'failed'],
  ])('knows when it %s', (_name, error, trouble) => expect(climberReportTrouble(error)).toBe(trouble));
});
