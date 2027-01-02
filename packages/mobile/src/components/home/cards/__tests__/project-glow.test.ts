import { whiteContrast } from '@boardsesh/playlist-covers';
import { describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  DynamicColorIOS: (appearances: { light: string }) => appearances.light,
  PlatformColor: (name: string) => name,
}));

import { projectLightColors } from '../../../../theme/colors';
import { projectGlowLayer } from '../project-glow';

type Hold = Parameters<typeof projectGlowLayer>[0]['holds'][number];
const hold = (role: Hold['role'], cx: number, cy: number): Hold => ({ role, cx, cy });
const glow = (holds: readonly Hold[]) =>
  projectGlowLayer({ key: 'climb', holds, board: { width: 1000, height: 1400 }, card: { width: 268, height: 136 } });

describe('the light behind a project', () => {
  it.each(['ground', 'hand', 'finish', 'start'] as const)('carries white text at full strength: %s', (name) => {
    expect(whiteContrast(projectLightColors[name])).toBeGreaterThanOrEqual(4.5);
  });

  it('comes from the start, the hands and the finish, and not from the feet', () => {
    const hands = [hold('STARTING', 300, 1200), hold('HAND', 500, 700), hold('FINISH', 600, 100)];
    const lit = glow(hands);
    expect(lit?.blobs).toHaveLength(3);
    expect(glow([...hands, hold('FOOT', 400, 1350), hold('FOOT', 800, 1300)])).toEqual(lit);
  });

  it('is a few lights however long the climb is, its first and last holds among them', () => {
    const middle = Array.from({ length: 30 }, (_, index) => hold('HAND', 100 + index * 20, 1200 - index * 35));
    const lit = glow([hold('FINISH', 600, 50), ...middle, hold('STARTING', 300, 1300)]);
    expect(lit?.blobs).toHaveLength(7);
    const gradients = JSON.stringify(lit?.blobs);
    const channels = (hex: string) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)).join(', ?');
    expect(gradients).toMatch(new RegExp(`${projectLightColors.finish}|${channels(projectLightColors.finish)}`, 'i'));
    expect(gradients).toMatch(new RegExp(`${projectLightColors.start}|${channels(projectLightColors.start)}`, 'i'));
  });

  it('is none without a hand hold', () => {
    expect(glow([])).toBeNull();
    expect(glow([hold('FOOT', 400, 1350)])).toBeNull();
  });
});
