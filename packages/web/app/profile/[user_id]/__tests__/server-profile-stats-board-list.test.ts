import { describe, expect, it } from 'vite-plus/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BOARD_TYPES } from '@boardsesh/profile-stats';
import { SUPPORTED_BOARDS } from '@boardsesh/shared-schema';
import { SUPPORTED_BOARDS as PICKER_BOARDS } from '@boardsesh/board-config';

const PROFILE_DIR = join(import.meta.dirname, '..');
const serverSource = readFileSync(join(PROFILE_DIR, 'server-profile-stats.ts'), 'utf-8');
const clientSource = readFileSync(join(PROFILE_DIR, 'hooks', 'use-profile-data.ts'), 'utf-8');

describe('profile aggregation', () => {
  it('avoids per-board logbook reads in both server and browser chart clients', () => {
    expect(clientSource).toContain('GET_PROFILE_CHARTS');
    for (const source of [serverSource, clientSource]) {
      expect(source).not.toMatch(/GET_USER_TICKS|cachedUserTicks|serverUserTicks|BOARD_TYPES\.map/);
    }
  });

  it('covers boards the picker deliberately withholds', () => {
    const missingFromPicker = [...SUPPORTED_BOARDS].filter((boardName) => !PICKER_BOARDS.includes(boardName));
    expect(missingFromPicker).toContain('spray');
    for (const boardName of missingFromPicker) {
      expect(BOARD_TYPES, boardName).toContain(boardName);
    }
  });
});
