import { describe, expect, it } from 'vite-plus/test';
import { cleanWorkoutSpecText, CreateWorkoutSchema } from '../workouts';
import { cleanWorkoutText } from '../workout-text';
import { WORKOUT_SPEC_MAX_BYTES, workoutSpecBytes } from '../workout-limits';

const oneLine = { multiline: false };
const lines = { multiline: true };

/**
 * Built from code points: the formatter would turn escapes for these into the
 * invisible characters themselves, which no reviewer can see in the source.
 */
const character = (...codePoints: number[]) => String.fromCodePoint(...codePoints);
const RIGHT_TO_LEFT_OVERRIDE = character(0x202e);
const LEFT_TO_RIGHT_EMBEDDING = character(0x202a);
const LEFT_TO_RIGHT_ISOLATE = character(0x2066);
const POP_DIRECTIONAL_ISOLATE = character(0x2069);
const LINE_SEPARATOR = character(0x2028);
const COMBINING_ACUTE = character(0x0301);
const FAMILY = character(0x1f468, 0x200d, 0x1f469, 0x200d, 0x1f467);
const CLIMBER = character(0x1f9d7, 0x1f3fd, 0x200d, 0x2640, 0xfe0f);
const SCOTLAND_FLAG = character(0x1f3f4, 0xe0067, 0xe0062, 0xe0073, 0xe0063, 0xe0074, 0xe007f);

describe('workout display text', () => {
  it.each([
    ['a bidi override', `Board${RIGHT_TO_LEFT_OVERRIDE}4x4s`, 'Board4x4s'],
    ['a bidi embedding', `${LEFT_TO_RIGHT_EMBEDDING}Volume`, 'Volume'],
    ['bidi isolates', `${LEFT_TO_RIGHT_ISOLATE}Pyramid${POP_DIRECTIONAL_ISOLATE}`, 'Pyramid'],
    ['C0 and C1 controls', `Vol${character(0)}um${character(7)}e${character(0x9b)}`, 'Volume'],
    ['a lone surrogate', `Ladder${String.fromCharCode(0xd800)}`, 'Ladder'],
  ])('removes %s', (_name, sent, stored) => {
    expect(cleanWorkoutText(sent, oneLine)).toBe(stored);
    expect(cleanWorkoutText(sent, lines)).toBe(stored);
  });

  it('keeps direction marks, visible Arabic signs, joiners, emoji sequences and flag tags', () => {
    for (const text of [
      `Crew ${FAMILY} session`,
      `Send ${character(0x2764, 0xfe0f)} it`,
      `Climber ${CLIMBER}`,
      `Scotland ${SCOTLAND_FLAG} board`,
      // Persian with a zero-width non-joiner, Devanagari with a joiner.
      character(0x0645, 0x06cc, 0x200c, 0x062e, 0x0648, 0x0627, 0x0647, 0x0645),
      character(0x0915, 0x094d, 0x200d, 0x0937),
      // Hebrew and Arabic text with their marks; Arabic number signs are visible.
      `${character(0x05e9, 0x05dc, 0x05d5, 0x05dd)}${character(0x200f)} 4x4`,
      `${character(0x0627, 0x0644, 0x061c)}1 ${character(0x0600)}12 ${character(0x06dd)}3`,
      `Left${character(0x200e)}right`,
      `Zero${character(0x200b)}width and ${character(0xfeff)}mark`,
    ]) {
      expect(cleanWorkoutText(text, oneLine)).toBe(text.normalize('NFC'));
    }
  });

  it('keeps line breaks and tabs only where text may span lines', () => {
    expect(cleanWorkoutText('Rest\r\nthen\tgo\nagain', lines)).toBe('Rest\r\nthen\tgo\nagain');
    expect(cleanWorkoutText(`Rest\r\nthen\tgo${LINE_SEPARATOR}again`, oneLine)).toBe('Rest then go again');
  });

  it('normalizes to NFC, unless that would push a value past its maximum', () => {
    expect(cleanWorkoutText(`Cafe${COMBINING_ACUTE}`, oneLine)).toBe(`Caf${character(0xe9)}`);
    // Removing a control between a letter and its accent still composes them.
    expect(cleanWorkoutText(`e${RIGHT_TO_LEFT_OVERRIDE}${COMBINING_ACUTE}`, oneLine)).toBe(character(0xe9));
    // Devanagari QA is a composition exclusion: NFC makes it two units, KA and a nukta.
    const atMaximum = character(0x0958).repeat(40);
    expect(cleanWorkoutText(atMaximum, { ...oneLine, maxLength: 40 })).toBe(atMaximum);
    expect(cleanWorkoutText(atMaximum, { ...oneLine, maxLength: 80 })).toBe(atMaximum.normalize('NFC'));
  });

  it('cleans only the text a climber reads, never references, and keeps every field valid', () => {
    const cleaned = cleanWorkoutSpecText(
      CreateWorkoutSchema.parse({
        externalRef: `plan${RIGHT_TO_LEFT_OVERRIDE}-1`,
        title: `Board${RIGHT_TO_LEFT_OVERRIDE} 4x4s`,
        notes: `Two\nlines${LEFT_TO_RIGHT_ISOLATE}`,
        blocks: [
          {
            type: 'freeClimbing',
            externalRef: `block${RIGHT_TO_LEFT_OVERRIDE}-1`,
            label: character(0x0958).repeat(40),
            instructions: `Easy${LEFT_TO_RIGHT_ISOLATE}`,
          },
        ],
      }),
    );
    expect(cleaned).toMatchObject({
      externalRef: `plan${RIGHT_TO_LEFT_OVERRIDE}-1`,
      title: 'Board 4x4s',
      notes: 'Two\nlines',
      blocks: [{ externalRef: `block${RIGHT_TO_LEFT_OVERRIDE}-1`, instructions: 'Easy' }],
    });
    expect(CreateWorkoutSchema.safeParse(cleaned).success).toBe(true);
  });
});

describe('stored workout size', () => {
  it('measures UTF-8, so multi-byte text counts for what it stores', () => {
    expect(workoutSpecBytes({ notes: 'abc' })).toBe('{"notes":"abc"}'.length);
    expect(workoutSpecBytes({ notes: character(0x4e2d) })).toBe('{"notes":""}'.length + 3);
  });

  it('fits every text field at its maximum in English, Chinese or Hindi, with ASCII references', () => {
    for (const letter of ['x', character(0x4e2d), character(0x0915)]) {
      const longest = CreateWorkoutSchema.parse({
        externalRef: 'x'.repeat(200),
        title: letter.repeat(80),
        notes: letter.repeat(2000),
        blocks: Array.from({ length: 12 }, (_, index) => ({
          type: 'freeClimbing',
          externalRef: `block-${index}-${'x'.repeat(190)}`,
          label: letter.repeat(40),
          instructions: letter.repeat(1000),
        })),
      });
      expect(workoutSpecBytes(longest)).toBeLessThanOrEqual(WORKOUT_SPEC_MAX_BYTES);
    }
  });
});
