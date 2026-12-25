import type { z } from 'zod';

type FileIssue = z.ZodError['issues'][number];

const MAX_QUOTED_NAME_LENGTH = 60;

/** How a row of each list is introduced before its climb or circuit name. */
const ROW_INTRODUCTIONS: Record<string, string> = {
  ascents: 'the ascent of',
  attempts: 'the attempt on',
  circuits: 'the circuit',
  climbs: 'the climb',
};

const EXPECTED_TYPES: Record<string, string> = {
  string: 'text',
  number: 'a number',
  int: 'a whole number',
  boolean: 'true or false',
  array: 'a list',
};

function readKey(container: unknown, key: PropertyKey): unknown {
  return container && typeof container === 'object' ? (container as Record<PropertyKey, unknown>)[key] : undefined;
}

export function quoteName(name: string): string {
  // Whole characters, so an emoji at the cut isn't split in two.
  const characters = Array.from(name.trim().slice(0, MAX_QUOTED_NAME_LENGTH * 2));
  const shortened = characters.slice(0, MAX_QUOTED_NAME_LENGTH).join('');
  return shortened.length < name.trim().length ? `"${shortened}…"` : `"${shortened}"`;
}

/**
 * A row by what the climber can look up in their file. Never by its position:
 * clients send a long logbook in batches, so the position here is not theirs.
 */
function describeRow(section: string, row: unknown): string {
  const lineNumber = readKey(row, 'lineNumber');
  if (typeof lineNumber === 'number') {
    return `line ${lineNumber}`;
  }
  const introduction = ROW_INTRODUCTIONS[section];
  const name = readKey(row, 'climb') ?? readKey(row, 'name');
  return introduction && typeof name === 'string' && name.trim()
    ? `${introduction} ${quoteName(name)}`
    : `one of the ${section}`;
}

function describeValue(issue: FileIssue, value: unknown): string {
  if (value === undefined || value === '') {
    return 'is missing';
  }
  if (issue.code === 'custom') {
    return issue.message;
  }
  if (issue.code === 'too_big' && typeof value === 'string') {
    return `is longer than ${issue.maximum.toLocaleString('en-US')} characters`;
  }
  const expectedType = issue.code === 'invalid_type' ? EXPECTED_TYPES[issue.expected] : undefined;
  return expectedType ? `should be ${expectedType}` : "isn't something we can read";
}

/**
 * One sentence about what is wrong with a climber's own logbook file, from the
 * first problem validation found in the request body (`{ data: <the file> }`).
 */
export function describeLogbookFileProblem(body: unknown, issue: FileIssue): string {
  const [root, section, rowIndex, rowField, ...deeper] = issue.path;
  if (root !== 'data' || section === undefined) {
    return "This doesn't look like a logbook export, so check that you picked the right file.";
  }

  const sectionContent = readKey(readKey(body, root), section);
  if (typeof rowIndex !== 'number') {
    const field = rowIndex ?? section;
    const value = rowIndex === undefined ? sectionContent : readKey(sectionContent, rowIndex);
    return `We couldn't read this file: "${String(field)}" ${describeValue(issue, value)}.`;
  }

  const row = readKey(sectionContent, rowIndex);
  const place = `We couldn't read ${describeRow(String(section), row)} in this file`;
  if (rowField === undefined) {
    return issue.code === 'custom' ? `${place}: ${issue.message}.` : `${place}.`;
  }
  const problem = deeper.length > 0 ? "isn't something we can read" : describeValue(issue, readKey(row, rowField));
  return `${place}: "${String(rowField)}" ${problem}.`;
}
