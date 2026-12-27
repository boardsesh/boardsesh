import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { toVideoCutError, type VideoCutErrorCode } from '../../../modules/video-cut/src/index';

vi.mock('expo-modules-core', () => ({ requireOptionalNativeModule: () => null }));
vi.mock('react-native', () => ({ findNodeHandle: () => null }));

const MODULE = join(__dirname, '../../../modules/video-cut');
const read = (path: string) => readFileSync(join(MODULE, path), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

type Fields = { required: string[]; optional: string[] };

function inTypeScript(name: string): Fields {
  const body = read('src/pair.ts').match(new RegExp(`export type ${name} = \\{([^}]*)\\}`))?.[1];
  const found = [...(body ?? '').matchAll(/(\w+)(\??): /g)];
  const named = (mark: string) =>
    found
      .filter(([, , optional]) => optional === mark)
      .map(([, field]) => field)
      .sort();
  return { required: named(''), optional: named('?') };
}

function inKotlin(name: string): Fields {
  const records = read('android/src/main/java/com/boardsesh/videocut/PairRecords.kt').split(/internal class /);
  const body = records.find((record) => record.startsWith(`${name}Record `)) ?? '';
  const named = (pattern: RegExp) => [...body.matchAll(pattern)].map(([, field]) => field).sort();
  return { required: named(/@Field @Required val (\w+)/g), optional: named(/@Field val (\w+): [^=\n]+\? = null/g) };
}

// Expo leaves out a field that has another name on the other side, without a word.
describe('the request of composePair on Android', () => {
  it.each(['PairRequest', 'PairSide', 'PairSegment', 'PairKeyframe', 'PairRect'])('has the names of %s', (name) => {
    const typed = inTypeScript(name);
    expect(typed.required.length).toBeGreaterThan(2);
    expect(inKotlin(name)).toEqual(typed);
  });

  it('has no field that is neither required nor null', () => {
    const records = read('android/src/main/java/com/boardsesh/videocut/PairRecords.kt');
    const optional = ['PairRequest', 'PairSide'].flatMap((name) => inKotlin(name).optional);
    expect(records.match(/@Field val/g)).toHaveLength(optional.length);
  });
});

// share-comparison.test.tsx takes this code from composePair to the dialog without another go.
describe('a phone that can never make the video', () => {
  const unsupported: VideoCutErrorCode = 'ERR_UNSUPPORTED';

  it.each([
    ['an encoder that takes the size neither way up', 'PairWriter'],
    ['HDR that it cannot tone-map', 'PairCanvas'],
  ])('says so in the code that JS knows: %s', (_why, file) => {
    const source = read(`android/src/main/java/com/boardsesh/videocut/${file}.kt`);
    const codes = [...source.matchAll(/VideoCutException\("(\w+)"/g)].map(([, code]) => code);
    expect(codes).toEqual([unsupported]);
    expect(toVideoCutError({ code: codes[0] }).code).toBe(unsupported);
  });
});

describe('the shader for HDR on Android', () => {
  const shader = read('android/src/main/assets/shaders/boardsesh_pair_hdr_to_sdr_es3.glsl').replace(/\/\/.*$/gm, '');
  const pq = shader.match(/vec3 applyPqBt2020ToBt709Ootf\([\s\S]*?\n\}/)?.[0] ?? '';

  // Black, and red or blue gym light, made every such pixel NaN in media3's own.
  it('never divides by a green of 0', () => {
    expect(pq).toContain('green = max(linearRgbBt2020.y, 1e-6)');
    expect(pq).toContain('clamp(green, 0.0, maxInputLuminance)');
    expect(pq).toContain('(nits / green)');
    expect(shader).not.toMatch(/\/ *\w+\.(?:y|g)\b/);
  });

  it('gives the gamma no colour below 0', () => {
    expect(pq).toContain('return clamp(linearRgbBt709, 0.0, 1.0)');
  });
});
