import { describe, expect, it } from 'vitest';
import { parseRosterPaste, ROSTER_PASTE_MAX_LINES, type RosterPasteResult } from '../comp-roster-paste';

const OPEN = { uuid: 'division-open', name: 'Open' };
const YOUTH = { uuid: 'division-youth', name: 'Youth' };

type Case = {
  name: string;
  text: string;
  divisions: Array<{ uuid: string; name: string }>;
  entrants: RosterPasteResult['entrants'];
  problems: RosterPasteResult['problems'];
};

const CASES: Case[] = [
  {
    name: 'name and division per line',
    text: 'Sam Okafor, Open\nMia Jansen, Youth',
    divisions: [OPEN, YOUTH],
    entrants: [
      { lineNumber: 1, screenName: 'Sam Okafor', divisionUuid: OPEN.uuid },
      { lineNumber: 2, screenName: 'Mia Jansen', divisionUuid: YOUTH.uuid },
    ],
    problems: [],
  },
  {
    name: 'division names match without case and spaces around are trimmed',
    text: '  Sam ,  open  ',
    divisions: [OPEN, YOUTH],
    entrants: [{ lineNumber: 1, screenName: 'Sam', divisionUuid: OPEN.uuid }],
    problems: [],
  },
  {
    name: 'blank lines are skipped but line numbers stay true',
    text: 'Sam, Open\n\n   \nMia, Youth\n',
    divisions: [OPEN, YOUTH],
    entrants: [
      { lineNumber: 1, screenName: 'Sam', divisionUuid: OPEN.uuid },
      { lineNumber: 4, screenName: 'Mia', divisionUuid: YOUTH.uuid },
    ],
    problems: [],
  },
  {
    name: 'Windows line endings',
    text: 'Sam, Open\r\nMia, Youth',
    divisions: [OPEN, YOUTH],
    entrants: [
      { lineNumber: 1, screenName: 'Sam', divisionUuid: OPEN.uuid },
      { lineNumber: 2, screenName: 'Mia', divisionUuid: YOUTH.uuid },
    ],
    problems: [],
  },
  {
    name: 'the last comma splits, so a name may hold a comma',
    text: 'Okafor, Sam, Youth',
    divisions: [OPEN, YOUTH],
    entrants: [{ lineNumber: 1, screenName: 'Okafor, Sam', divisionUuid: YOUTH.uuid }],
    problems: [],
  },
  {
    name: 'a tab splits a spreadsheet column',
    text: 'Okafor, Sam\tOpen',
    divisions: [OPEN, YOUTH],
    entrants: [{ lineNumber: 1, screenName: 'Okafor, Sam', divisionUuid: OPEN.uuid }],
    problems: [],
  },
  {
    name: 'with one division it may be left out',
    text: 'Sam\nMia,',
    divisions: [OPEN],
    entrants: [
      { lineNumber: 1, screenName: 'Sam', divisionUuid: OPEN.uuid },
      { lineNumber: 2, screenName: 'Mia', divisionUuid: OPEN.uuid },
    ],
    problems: [],
  },
  {
    name: 'with one division a comma that names none stays in the name',
    text: 'Okafor, Sam',
    divisions: [OPEN],
    entrants: [{ lineNumber: 1, screenName: 'Okafor, Sam', divisionUuid: OPEN.uuid }],
    problems: [],
  },
  {
    name: 'with several divisions a missing one is a problem',
    text: 'Sam',
    divisions: [OPEN, YOUTH],
    entrants: [],
    problems: [{ lineNumber: 1, kind: 'missing_division', text: 'Sam' }],
  },
  {
    name: 'an unknown division names what was typed',
    text: 'Sam, Masters',
    divisions: [OPEN, YOUTH],
    entrants: [],
    problems: [{ lineNumber: 1, kind: 'unknown_division', text: 'Sam, Masters', divisionName: 'Masters' }],
  },
  {
    name: 'a name over 16 characters',
    text: 'Alexandria Okafor-Smith, Open',
    divisions: [OPEN, YOUTH],
    entrants: [],
    problems: [{ lineNumber: 1, kind: 'too_long', text: 'Alexandria Okafor-Smith, Open' }],
  },
  {
    name: 'an empty name',
    text: ', Open',
    divisions: [OPEN, YOUTH],
    entrants: [],
    problems: [{ lineNumber: 1, kind: 'empty', text: ', Open' }],
  },
  {
    name: 'emoji count once toward the 16',
    text: '🧗🧗🧗🧗🧗🧗🧗🧗🧗🧗🧗🧗🧗🧗🧗🧗, Open',
    divisions: [OPEN, YOUTH],
    entrants: [{ lineNumber: 1, screenName: '🧗🧗🧗🧗🧗🧗🧗🧗🧗🧗🧗🧗🧗🧗🧗🧗', divisionUuid: OPEN.uuid }],
    problems: [],
  },
  {
    name: 'good lines are kept beside bad ones',
    text: 'Sam, Open\nMia, Masters\nAna, Youth',
    divisions: [OPEN, YOUTH],
    entrants: [
      { lineNumber: 1, screenName: 'Sam', divisionUuid: OPEN.uuid },
      { lineNumber: 3, screenName: 'Ana', divisionUuid: YOUTH.uuid },
    ],
    problems: [{ lineNumber: 2, kind: 'unknown_division', text: 'Mia, Masters', divisionName: 'Masters' }],
  },
];

describe('parseRosterPaste', () => {
  it.each(CASES)('$name', ({ text, divisions, entrants, problems }) => {
    const result = parseRosterPaste(text, divisions);
    expect(result.entrants).toEqual(entrants);
    expect(result.problems).toEqual(problems);
    expect(result.tooManyLines).toBe(false);
  });

  it('flags a paste longer than the server takes at once', () => {
    const lines = Array.from({ length: ROSTER_PASTE_MAX_LINES + 1 }, (_, index) => `Climber ${index}, Open`);
    const result = parseRosterPaste(lines.join('\n'), [OPEN]);
    expect(result.tooManyLines).toBe(true);
    expect(result.entrants).toHaveLength(ROSTER_PASTE_MAX_LINES + 1);
  });

  it('takes exactly the limit', () => {
    const lines = Array.from({ length: ROSTER_PASTE_MAX_LINES }, (_, index) => `Climber ${index}`);
    expect(parseRosterPaste(lines.join('\n'), [OPEN]).tooManyLines).toBe(false);
  });

  it('reads nothing from an empty paste', () => {
    expect(parseRosterPaste('\n \n', [OPEN])).toEqual({ entrants: [], problems: [], tooManyLines: false });
  });
});
