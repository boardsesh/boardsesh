/// <reference types="node" />

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { nativeGateDecision } from './helpers/native-gate';

const table = 'packages/shared/video-edit/src/test-cases/placement.json';

describe('the video placement table that JS, Swift and Kotlin share', () => {
  it('is where the native tests read it', () => {
    expect(existsSync(resolve(import.meta.dirname, '../..', table))).toBe(true);
  });

  it.each(['ios', 'android'])('runs the native tests on %s when only the table changed', (platform) => {
    expect(nativeGateDecision(table, platform)).toBe('should_build=true');
  });

  it.each(['ios', 'android'])('leaves the rest of the package to JS on %s', (platform) => {
    expect(nativeGateDecision('packages/shared/video-edit/src/drawing.ts', platform)).toBe('should_build=false');
  });
});
