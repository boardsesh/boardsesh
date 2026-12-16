import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  assertCppStoryCapture,
  cppStorySourceSha256,
  createCppStoryCapture,
  isCppStorySource,
  resolveCppFrameInput,
} from '../lib/cpp-story-provenance';
import { CPP_TARGETS, cppCaptureNames, readCppPage } from '../lib/screenshot-cpp';
import { cppStoryCaptures, cppStoryRecipes } from '../lib/mobile-visual-stories';
const roots: string[] = [];
afterEach(() => {
  roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true }));
});
function setup(target: (typeof CPP_TARGETS)[number], device = 'iphone-16-pro-max') {
  const root = mkdtempSync(join(tmpdir(), 'cpp-story-'));
  roots.push(root);
  for (const capture of cppStoryCaptures(readCppPage(target), device.startsWith('ipad-') ? 'ipad' : 'phone')) {
    writeFileSync(join(root, capture.name + '.png'), capture.storyId);
  }
  const expected = { target, locale: 'en-US', device, sourceSha256: 'a'.repeat(64) };
  return {
    root,
    expected,
    capture: createCppStoryCapture({ ...expected, theme: 'dark', variant: 'liquidGlass', renderMode: 'classic' }, root),
  };
}
describe('explicit CPP story provenance', () => {
  it('includes the replay pin used by the native Island but excludes generated output', () => {
    expect(isCppStorySource('packages/shared-schema/src/caption-climb-match.ts')).toBe(true);
    expect(isCppStorySource(readCppPage('moonboard').fixtureReference!)).toBe(true);
    expect(isCppStorySource('app-stores/apple/cpp/moonboard/metadata/en-US/presentation.json')).toBe(false);
  });

  it.each(CPP_TARGETS)(
    'frames %s with the exact phone and iPad story inventory',
    (target) => {
      const sourceSha256 = cppStorySourceSha256();
      for (const device of ['iphone-16-pro', 'ipad-pro-11-inch-m5']) {
        const { root, capture } = setup(target, device);
        const page = readCppPage(target);
        const recipes = cppStoryRecipes(page, device.startsWith('ipad-') ? 'ipad' : 'phone');
        const names = [...new Set(recipes.flatMap((recipe) => recipe.sources))];
        const proof = { ...capture, sourceSha256 };
        writeFileSync(join(root, 'cpp-capture.json'), JSON.stringify(proof));
        expect(resolveCppFrameInput(root, names, proof)).toEqual({ recipes, provenance: { storyCapture: proof } });
        expect(recipes).toHaveLength(9);
        for (const invalid of [names.slice(1), [...names, 'extra.png']]) {
          expect(() => resolveCppFrameInput(root, invalid, proof)).toThrow('Incomplete CPP story capture');
        }
      }
    },
    30_000,
  );

  it('rejects duplicate story PNGs and requires the LED scene only for Kilter recordings', () => {
    const { root, capture } = setup('kilter', 'iphone-16-pro');
    const proof = { ...capture, sourceSha256: cppStorySourceSha256() };
    const path = join(root, 'cpp-capture.json');
    const names = capture.captures.map(({ name }) => name + '.png');
    expect(names).not.toContain('04-led.png');
    writeFileSync(path, JSON.stringify(proof));
    for (const invalid of [
      [...names, '04-led.png'],
      [...names, names[0]],
    ]) {
      expect(() => resolveCppFrameInput(root, invalid, proof)).toThrow('Incomplete CPP story capture');
    }
    const recording = { target: 'kilter', fixtureSha256: 'a'.repeat(64), verified: true };
    writeFileSync(path, JSON.stringify(recording));
    expect(() => resolveCppFrameInput(root, names, proof)).toThrow('Incomplete CPP capture');
    const recorded = cppCaptureNames(readCppPage('kilter'), capture.device);
    const withoutLed = recorded.filter((name) => name !== '04-led.png');
    expect(() => resolveCppFrameInput(root, withoutLed, proof)).toThrow('04-led.png');
    expect(resolveCppFrameInput(root, recorded, proof).provenance).toEqual({ fixtureSha256: recording.fixtureSha256 });
  }, 30_000);

  it('frames initial recordings without a pin and rejects ambiguous replay evidence', () => {
    const { root, expected } = setup('kilter');
    const path = join(root, 'cpp-capture.json');
    const names = cppCaptureNames(readCppPage('kilter'), expected.device);
    const initial = { target: 'kilter', verified: false };
    writeFileSync(path, JSON.stringify(initial));
    expect(resolveCppFrameInput(root, names, expected).provenance.fixtureSha256).toBeUndefined();
    const pin = { fixtureSha256: 'a'.repeat(64) };
    for (const invalid of [
      { ...initial, ...pin },
      { ...initial, verified: true },
      { ...initial, ...pin, verified: true, kind: 'unknown' },
      { ...initial, verified: true, fixtureSha256: 'bad' },
      { target: 'kilter', ...pin },
    ]) {
      writeFileSync(path, JSON.stringify(invalid));
      expect(() => resolveCppFrameInput(root, names, expected)).toThrow(/CPP/);
    }
  });

  it.each(CPP_TARGETS)('accepts complete %s scene pixels for phone and iPad', (target) => {
    for (const device of ['iphone-16-pro-max', 'ipad-pro-13-inch-m5']) {
      const { root, expected, capture } = setup(target, device);
      expect(() => assertCppStoryCapture(capture, expected, root)).not.toThrow();
      expect(capture).not.toHaveProperty('fixtureSha256');
      expect(capture).not.toHaveProperty('verified');
    }
  });
  it.each(['source', 'locale', 'device', 'target', 'scene', 'pixels', 'missing', 'recorded'])(
    'rejects changed %s evidence',
    (change) => {
      const { root, expected, capture } = setup('moonboard');
      if (change === 'source') {
        capture.sourceSha256 = 'b'.repeat(64);
      }
      if (change === 'locale') {
        capture.locale = 'fr';
      }
      if (change === 'device') {
        capture.device = 'ipad-pro-13-inch-m5';
      }
      if (change === 'target') {
        capture.target = 'kilter';
      }
      if (change === 'scene') {
        capture.captures[0].storyId = 'player--kilter';
      }
      if (change === 'pixels') {
        writeFileSync(join(root, capture.captures[0].name + '.png'), 'changed');
      }
      if (change === 'missing') {
        rmSync(join(root, capture.captures[0].name + '.png'));
      }
      if (change === 'recorded') {
        Object.assign(capture, { fixtureSha256: 'a'.repeat(64), verified: true });
      }
      expect(() => assertCppStoryCapture(capture, expected, root)).toThrow();
    },
  );
});
