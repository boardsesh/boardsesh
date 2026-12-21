import { screenNameProblem, type ScreenNameProblem } from './comp-screen-name';

/** The server's limit for one paste (`addCompEntrants`). */
export const ROSTER_PASTE_MAX_LINES = 100;

export type RosterPasteDivision = { uuid: string; name: string };

export type RosterPasteEntrant = { lineNumber: number; screenName: string; divisionUuid: string };

export type RosterPasteProblem =
  | { lineNumber: number; kind: ScreenNameProblem; text: string }
  | { lineNumber: number; kind: 'missing_division'; text: string }
  | { lineNumber: number; kind: 'unknown_division'; text: string; divisionName: string };

export type RosterPasteResult = {
  entrants: RosterPasteEntrant[];
  problems: RosterPasteProblem[];
  /** More non-blank lines than one paste may add. */
  tooManyLines: boolean;
};

function normalise(name: string): string {
  return name.trim().toLocaleLowerCase();
}

/**
 * Splits one line into a name and a division. A tab wins (a spreadsheet
 * column); otherwise the last comma, so "Smith, Jo, Open" is "Smith, Jo" in
 * Open. When the part after the last comma names no division and the category
 * has only one, the whole line is the name.
 */
function splitLine(
  line: string,
  divisionsByName: ReadonlyMap<string, string>,
  onlyDivisionUuid: string | null,
): { screenName: string; divisionText: string | null; divisionUuid: string | null } {
  const tab = line.lastIndexOf('\t');
  const comma = line.lastIndexOf(',');
  const separator = tab >= 0 ? tab : comma;
  if (separator < 0) {
    return { screenName: line.trim(), divisionText: null, divisionUuid: onlyDivisionUuid };
  }
  const screenName = line.slice(0, separator).trim();
  const divisionText = line.slice(separator + 1).trim();
  if (divisionText.length === 0) {
    return { screenName, divisionText: null, divisionUuid: onlyDivisionUuid };
  }
  const divisionUuid = divisionsByName.get(normalise(divisionText)) ?? null;
  if (!divisionUuid && onlyDivisionUuid && tab < 0) {
    return { screenName: line.trim(), divisionText: null, divisionUuid: onlyDivisionUuid };
  }
  return { screenName, divisionText, divisionUuid };
}

/**
 * Reads a pasted roster: one climber per line, "name, division". Division
 * names match without case. Blank lines are skipped; with one division the
 * division can be left out. Every problem is reported with its line number,
 * because the server adds every line or none.
 */
export function parseRosterPaste(text: string, divisions: readonly RosterPasteDivision[]): RosterPasteResult {
  const divisionsByName = new Map(divisions.map((division) => [normalise(division.name), division.uuid]));
  const onlyDivisionUuid = divisions.length === 1 ? divisions[0].uuid : null;
  const entrants: RosterPasteEntrant[] = [];
  const problems: RosterPasteProblem[] = [];
  let lineCount = 0;

  text.split(/\r\n|\r|\n/).forEach((rawLine, index) => {
    if (rawLine.trim().length === 0) {
      return;
    }
    lineCount += 1;
    const lineNumber = index + 1;
    const line = rawLine.trim();
    const { screenName, divisionText, divisionUuid } = splitLine(line, divisionsByName, onlyDivisionUuid);
    const nameProblem = screenNameProblem(screenName);
    if (nameProblem) {
      problems.push({ lineNumber, kind: nameProblem, text: line });
      return;
    }
    if (!divisionUuid) {
      problems.push(
        divisionText
          ? { lineNumber, kind: 'unknown_division', text: line, divisionName: divisionText }
          : { lineNumber, kind: 'missing_division', text: line },
      );
      return;
    }
    entrants.push({ lineNumber, screenName, divisionUuid });
  });

  return { entrants, problems, tooManyLines: lineCount > ROSTER_PASTE_MAX_LINES };
}
