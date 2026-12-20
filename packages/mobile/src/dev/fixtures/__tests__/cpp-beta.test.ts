import { expect, it } from 'vitest';
import { buildShareBetaListItems } from '../../../lib/share-beta-list';
import { buildCppBetaShare, cppBetaClimb } from '../cpp-beta';
import { createCppStoryPresentation } from '../cpp-presentation';
import { CPP_STORY_SCENES } from '../cpp-scenes';

it.each([
  ['kilter', 'Morning circuit', 'V4', 'suggested'],
  ['tension', "Casey's", 'V2', 'suggested'],
  ['moonboard', 'WAIT HOLD ON', 'V7', 'other'],
  ['spray', 'Black Pearl', 'V4', 'other'],
] as const)(
  'shows the matching %s send first without claiming an unsupported caption match',
  (target, name, grade, source) => {
    expect(CPP_STORY_SCENES[target]).toContain('beta');
    const presentation = createCppStoryPresentation(target, 'beta');
    const featured = cppBetaClimb(presentation);
    expect(featured.name).toBe(name);
    const { board, caption, ascents, suggestions, climbs, spray } = buildCppBetaShare(presentation);
    expect(climbs[0]).toEqual(featured);
    expect(caption).toContain(name);
    expect(caption).toContain(`${grade} · ${board.angle}°`);
    expect(caption).toContain(presentation.label);
    expect(suggestions).toHaveLength(source === 'suggested' ? 1 : 0);
    const rows = buildShareBetaListItems({ ascents, suggestions, isSearching: false }).filter(
      (item) => item.kind === 'ascent',
    );
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({
      source,
      ascent: {
        boardType: target,
        angle: board.angle,
        climbName: name,
        climbUuid: featured.uuid,
        frames: featured.frames,
        difficultyName: featured.difficulty,
        hasBetaVideo: false,
        status: 'flash',
      },
    });
    expect(spray?.photoId).toBe(target === 'spray' ? 'spray-liz' : undefined);
    for (const [index, ascent] of ascents.entries()) {
      expect(ascent.climbUuid).toBe(climbs[index].uuid);
      expect(ascent.setterUsername).not.toMatch(/Story climber|Test User/);
    }
  },
);

it('rejects a missing or mismatched board instead of showing another climb', () => {
  const fixture = createCppStoryPresentation('kilter', 'beta');
  expect(() => cppBetaClimb({ ...fixture, climbs: [] })).toThrow('Missing beta climb');
  const featured = cppBetaClimb(fixture);
  expect(() => cppBetaClimb({ ...fixture, climbs: [{ ...featured, boardType: 'moonboard' }] })).toThrow(
    'Missing beta climb',
  );
});
