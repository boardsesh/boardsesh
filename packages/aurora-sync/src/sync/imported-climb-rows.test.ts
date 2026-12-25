import { describe, expect, it } from 'vitest';
import { keepOneRowPerClimb } from './imported-climb-rows';

const row = (uuid: string, frames: string, isDraft: boolean) => ({
  uuid,
  frames,
  isDraft,
  boardType: 'kilter',
  layoutId: 1,
});

describe('keepOneRowPerClimb', () => {
  it('returns every row of a file that lists each climb once', () => {
    const rows = [row('one', 'p1r42', true), row('two', 'p1r42', false)];
    expect(keepOneRowPerClimb(rows)).toEqual(rows);
  });

  it('keeps the last published row, also when a draft follows it', () => {
    const lastPublished = row('one', 'p3r42', false);
    expect(
      keepOneRowPerClimb([
        row('one', 'p1r42', true),
        row('one', 'p2r42', false),
        lastPublished,
        row('one', 'p4r42', true),
      ]),
    ).toEqual([lastPublished]);
  });

  it('keeps the last draft when no row is published', () => {
    const lastDraft = row('one', 'p2r42', true);
    expect(keepOneRowPerClimb([row('one', 'p1r42', true), lastDraft])).toEqual([lastDraft]);
  });
});
