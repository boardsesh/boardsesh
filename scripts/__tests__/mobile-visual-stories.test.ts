import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  cppStoryCaptures,
  cppStoryRecipes,
  cppStillPlan,
  iosPhoneCaptures,
  iosStoreCapture,
  readVisualStoryCaptures,
  storyForCaptureName,
} from '../lib/mobile-visual-stories';
import { CPP_TARGETS, readCppPage } from '../lib/screenshot-cpp';
import {
  CAPTION_LOCALES,
  IOS_CAMPAIGN_CAPTURE_NAMES,
  resolveScreenshotRecipes,
  screenshotCaptions,
} from '../lib/screenshot-presentation';

const maestroRoot = resolve(import.meta.dirname, '../../packages/mobile/.maestro');
describe('visual capture inventory', () => {
  it.each(
    readdirSync(maestroRoot).filter(
      (name) => /^(app-store(?!-cpp)|help\.|onboarding)/.test(name) && name.endsWith('.yaml'),
    ),
  )('preserves each filename and assigns an isolated view: %s', (filename) => {
    const captures = readVisualStoryCaptures(resolve(maestroRoot, filename));
    expect(captures.length).toBeGreaterThan(0);
    for (const capture of captures) {
      expect(capture.name).toMatch(/^[a-z0-9-]+$/);
      expect(capture.storyId).toMatch(/^[a-z0-9-]+--[a-z0-9-]+$/);
    }
  });

  it('uses the one-scroll Profile and its full Logbook in the iPhone capture inventory', () => {
    const profileScreens = expect.arrayContaining([
      { name: '09-profile', storyId: 'profile-summary--established' },
      { name: '08-logbook', storyId: 'logbook-screen--cross-board' },
    ]);
    expect(IOS_CAMPAIGN_CAPTURE_NAMES.map(iosStoreCapture)).toEqual(profileScreens);
    expect(readVisualStoryCaptures(resolve(maestroRoot, 'app-store.yaml'), 'ios-store')).toEqual(profileScreens);
  });

  it.each(['app-store-ipad.yaml', 'app-store-duo.yaml'])('uses the one-scroll Profile in %s', (filename) => {
    expect(readVisualStoryCaptures(resolve(maestroRoot, filename), 'ios-store')).toContainEqual({
      name: '05-profile',
      storyId: 'profile-summary--established',
    });
  });

  it('positions workouts above the floating Start button on compact phones', () => {
    expect(readVisualStoryCaptures(resolve(maestroRoot, 'app-store-duo.yaml'), 'ios-store')).toContainEqual({
      name: '07-workout-generator',
      storyId: 'workout-generator--options',
    });
    const standard = IOS_CAMPAIGN_CAPTURE_NAMES.map(iosStoreCapture);
    expect(iosPhoneCaptures('iphone-16-pro-max')).toEqual(standard);
    expect(iosPhoneCaptures('iphone-16-pro')).toEqual(
      standard.map((capture) =>
        capture.name === '05-workout-generator' ? { ...capture, storyId: 'workout-generator--compact' } : capture,
      ),
    );
    expect(iosStoreCapture('03-workout-generator.png').storyId).toBe('workout-generator--volume');
    expect(storyForCaptureName('07-workout-generator')).toBe('workout-generator--volume');
  });

  it.each(CAPTION_LOCALES)('frames the current Profile and session workouts on every Apple device in %s', (locale) => {
    for (const device of [
      'iphone-16-pro',
      'iphone-16-pro-max',
      'iphone-duo',
      'ipad-pro-11-inch-m5',
      'ipad-pro-13-inch-m5',
    ]) {
      const standardPhone = device.startsWith('iphone-16-');
      const captures = standardPhone ? IOS_CAMPAIGN_CAPTURE_NAMES : Object.keys(screenshotCaptions('ios', device));
      const recipes = resolveScreenshotRecipes('ios', device, captures, locale);
      if (standardPhone) {
        expect(iosStoreCapture('03-climbs.png').storyId).toBe('climbs--wall');
        expect(iosStoreCapture('16-wall-status.png').storyId).toBe('wall-status--connected');
        expect(recipes[3]).toMatchObject({
          caption: 'storePresence',
          layout: 'store-presence',
          sources: ['03-climbs.png', '16-wall-status.png'],
        });
        expect(recipes[4]).toMatchObject({ caption: 'storeProjects', sources: ['07-playlist-detail.png'] });
      }
      expect(recipes[5]).toMatchObject({
        output: standardPhone ? '05-one-logbook.png' : '05-profile.png',
        caption: 'profile',
        sources: [standardPhone ? '09-profile.png' : '05-profile.png'],
      });
      const workout = recipes.find((recipe) =>
        recipe.sources.some((source) => source.endsWith('-workout-generator.png')),
      );
      expect(workout?.caption).toBe('storeWorkout');
    }
  });

  it('keeps the Android composite and help screenshots on their existing views', () => {
    const android = readVisualStoryCaptures(resolve(maestroRoot, 'app-store-android.yaml'));
    expect(android).toContainEqual({ name: '06-profile', storyId: 'progress--overview' });
    expect(android).toContainEqual({ name: '14-logbook', storyId: 'logbook--populated' });
    expect(readVisualStoryCaptures(resolve(maestroRoot, 'help.yaml'))).toContainEqual({
      name: '08-logbook',
      storyId: 'logbook--populated',
    });
  });

  it.each(CPP_TARGETS)('uses each exact CPP board geometry for %s', (target) => {
    const page = readCppPage(target);
    for (const device of ['phone', 'ipad'] as const) {
      const captures = cppStoryCaptures(page, device);
      expect(captures.map((capture) => capture.name + '.png').sort()).toEqual(
        [...new Set(cppStoryRecipes(page, device).flatMap((recipe) => recipe.sources))].sort(),
      );
      for (const [index, board] of page.heroBoards.entries()) {
        expect(captures.find((capture) => capture.name === `hero-${index + 1}`)?.storyId).toBe(`player--${board.id}`);
      }
      for (const capture of captures.filter(({ name }) => !/^(hero|other)-/.test(name) && name !== '08-island')) {
        expect(capture.storyId).toBe(`cpp-scenes--${target}-${capture.name.replace(/^\d+-/, '')}`);
      }
    }
  });
  it.each(CPP_TARGETS)('shows the %s playlist without changing recorded replay inputs', (target) => {
    const page = readCppPage(target);
    for (const device of ['phone', 'ipad'] as const) {
      const recipes = cppStoryRecipes(page, device);
      const slot = target === 'spray' ? 4 : 2;
      expect(recipes[slot]).toEqual({
        output: page.recipes[device][slot].output,
        caption: 'cppPlaylist',
        layout: 'screen',
        sources: ['07-playlist.png'],
      });
      expect(cppStoryCaptures(page, device)).toContainEqual({
        storyId: `cpp-scenes--${target}-playlist`,
        name: '07-playlist',
      });
      expect(recipes.some(({ sources }) => sources.includes('05-queue.png'))).toBe(
        target === 'moonboard' || target === 'spray',
      );
      expect(page.recipes[device].some(({ sources }) => sources.includes('05-queue.png'))).toBe(true);
      if (target !== 'spray') {
        expect(page.recipes[device][slot].sources).not.toContain('07-playlist.png');
      }
    }
  });

  it.each(CPP_TARGETS)('links beta on %s without advertising unsupported stickers', (target) => {
    const page = readCppPage(target);
    for (const device of ['phone', 'ipad'] as const) {
      const originals = page.recipes[device];
      const slot = originals.findIndex(({ sources }) => sources.includes('02-search.png'));
      expect(cppStoryRecipes(page, device)[slot]).toEqual({
        output: originals[slot].output,
        caption: target === 'spray' ? 'cppLinkBeta' : 'cppReel',
        layout: 'store-beta',
        sources: target === 'spray' ? ['02-beta.png', 'hero-1.png'] : ['02-beta.png'],
      });
      expect(cppStoryCaptures(page, device)).toContainEqual({
        storyId: `cpp-scenes--${target}-beta`,
        name: '02-beta',
      });
      expect(originals[slot].sources).toEqual(['02-search.png']);
    }
  });

  it('refuses to hide a composite or a native card with a playlist', () => {
    const page = readCppPage('kilter');
    for (const slot of [0, 5]) {
      const invalid = { ...page.recipes.phone[slot], story: 'playlist' };
      expect(() => cppStoryRecipes({ ...page, recipes: { ...page.recipes, phone: [invalid] } }, 'phone')).toThrow(
        'Unsupported CPP story',
      );
    }
  });

  it.each(CPP_TARGETS)('isolates every %s sheet without changing recipe inputs', (target) => {
    const page = readCppPage(target);
    for (const device of ['phone', 'ipad'] as const) {
      const plan = cppStillPlan(page, device, false);
      const canonical = cppStoryCaptures(page, device);
      expect(plan.map(({ name }) => name).sort()).toEqual(canonical.map(({ name }) => name).sort());
      expect(plan[0].cppNavigation).toBe('prime');
      expect(cppStillPlan(page, device, true)[0].cppNavigation).toBe('reprime');
      const firstSheet = plan.findIndex(({ cppNavigation }) => cppNavigation === 'restart');
      expect(firstSheet).toBeGreaterThan(plan.findIndex(({ name }) => name.endsWith('-workout')));
      expect(plan.slice(1, firstSheet).every(({ cppNavigation }) => cppNavigation === 'reuse')).toBe(true);
      for (const capture of plan.slice(firstSheet)) {
        if (capture.nativeActivityBoard) {
          expect(capture).toBe(plan.at(-1));
          expect(capture.cppNavigation).toBeUndefined();
        } else {
          expect(capture.cppNavigation).toBe('restart');
          expect(capture.storyId).toMatch(/-(queue|search|status)$/);
        }
      }
      expect(plan.filter(({ cppNavigation }) => cppNavigation === 'restart')).toHaveLength(
        target === 'moonboard' ? 2 : 1,
      );
    }
  });
  it('rejects a target whose primary board has no corresponding scene fixture', () => {
    const page = readCppPage('moonboard');
    expect(() => cppStoryCaptures({ ...page, primaryBoard: { ...page.primaryBoard, id: 'unknown' } }, 'phone')).toThrow(
      'No CPP scene fixtures',
    );
  });
  it('dispatches visual captures before the live runner and never executes inventory commands', () => {
    const source = readFileSync(resolve(import.meta.dirname, '../mobile-screenshots.ts'), 'utf8');
    expect(source).toMatch(
      /if \(options\.flow !== 'smoke'\)\s*\{\s*return runVisualStories\(options, platform\);\s*\}/,
    );
    const runner = source.slice(source.indexOf('function runVisualStories('), source.indexOf('function runPlatform('));
    expect(runner).toContain('readVisualStoryCaptures(');
    expect(runner).toContain('settleAfterStory(');
    expect(runner).not.toContain('renderedFlowFileForIosDevice(');
    expect(runner).not.toContain('runIosMaestroFlow(flowFile)');
    expect(runner).not.toContain('buildAndroidMaestroArgs(');
    expect(runner).not.toContain('buildScreenshotSessionEnv(');
  });
  it('never substitutes a generic board for an unknown capture', () => {
    expect(() => storyForCaptureName('00-new-board-view')).toThrow('No view story');
    expect(storyForCaptureName('00-tension-board-view')).toBe('player--tension');
    expect(storyForCaptureName('00-moonboard-2024-view')).toBe('player--moonboard-2024');
  });
});
