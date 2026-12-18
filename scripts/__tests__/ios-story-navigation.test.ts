import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseAllDocuments } from 'yaml';
import { iosStoryNavigationFlow } from '../lib/ios-story-navigation';
import { navigateVisualStory } from '../lib/mobile-visual-stories';
import { StoryReadyTimeout } from '../lib/mobile-stories';

describe('iOS story navigation confirmation', () => {
  it('handles a missing prompt but bounds retries and verifies a present prompt disappeared in portrait', () => {
    const documents = parseAllDocuments(
      iosStoryNavigationFlow(
        'com.boardsesh.app',
        'com.boardsesh.app://dev/stories/climbs--populated?shot=123',
        'LANDSCAPE_LEFT',
      ),
    );
    expect(documents.every((document) => document.errors.length === 0)).toBe(true);
    expect(documents[1].toJSON()).toEqual([
      { setOrientation: 'PORTRAIT' },
      { openLink: 'com.boardsesh.app://dev/stories/climbs--populated?shot=123&captureOrientation=landscape' },
      { tapOn: { text: '^Open$', optional: true } },
      { repeat: { times: 3, while: { visible: '.*Open in.*Boardsesh.*' }, commands: [{ tapOn: '^Open$' }] } },
      { assertNotVisible: { text: '.*Open in.*Boardsesh.*' } },
      { setOrientation: 'LANDSCAPE_LEFT' },
      { waitForAnimationToEnd: { timeout: 10000 } },
    ]);
  });
  it('requests portrait content readiness for phone captures', () => {
    const flow = iosStoryNavigationFlow(
      'com.boardsesh.app',
      'com.boardsesh.app://dev/stories/player--kilter?shot=123',
      'PORTRAIT',
    );
    expect(flow).toContain('captureOrientation=portrait');
    expect(flow).not.toContain('LANDSCAPE');
  });
});

describe('reusing an oriented CPP simulator', () => {
  const directories: string[] = [];
  afterEach(() => {
    directories.splice(0).forEach((directory) => rmSync(directory, { recursive: true, force: true }));
    vi.restoreAllMocks();
  });

  function setup() {
    const directory = mkdtempSync(join(tmpdir(), 'story-link-'));
    directories.push(directory);
    vi.spyOn(Date, 'now').mockReturnValue(123);
    return {
      directory,
      storyId: 'cpp-scenes--kilter-status',
      appId: 'com.boardsesh.app',
      orientation: 'LANDSCAPE_LEFT' as const,
      cppNavigation: 'reuse' as const,
      route: (shot: number) => `dev/stories/cpp-scenes--kilter-status?shot=${shot}&locale=es`,
      openUrl: vi.fn(() => 0),
      restart: vi.fn(() => true),
      runFlow: vi.fn((_path: string) => 0),
      waitForPaint: vi.fn(),
    };
  }

  it('preserves the orientation, locale and exact shot when the scheme is already approved', () => {
    const session = setup();
    expect(navigateVisualStory(session)).toBe(123);
    expect(session.openUrl).toHaveBeenCalledWith(
      'com.boardsesh.app://dev/stories/cpp-scenes--kilter-status?shot=123&locale=es&captureOrientation=landscape',
    );
    expect(session.waitForPaint).toHaveBeenCalledWith(123);
    expect(session.runFlow).not.toHaveBeenCalled();
    expect(session.restart).not.toHaveBeenCalled();
  });

  it.each(['timeout', 'open failed'])('retries %s once with a different shot and checks the prompt', (failure) => {
    const session = setup();
    if (failure === 'timeout') {
      session.waitForPaint.mockImplementationOnce(() => {
        throw new StoryReadyTimeout();
      });
    } else {
      session.openUrl.mockReturnValue(1);
    }
    expect(navigateVisualStory(session)).toBe(124);
    expect(session.restart).toHaveBeenCalledOnce();
    expect(session.restart).toHaveBeenCalledBefore(session.runFlow);
    expect(session.runFlow).toHaveBeenCalledOnce();
    const yaml = readFileSync(session.runFlow.mock.calls[0][0], 'utf8');
    expect(yaml).toContain('shot=124&locale=es&captureOrientation=landscape');
    expect(yaml).toContain('assertNotVisible');
    expect(session.waitForPaint).toHaveBeenLastCalledWith(124);
  });

  it('refuses a retry when the fresh app root was never ready', () => {
    const session = setup();
    session.openUrl.mockReturnValue(1);
    session.restart.mockReturnValue(false);
    expect(() => navigateVisualStory(session)).toThrow('Story root did not restart');
    expect(session.runFlow).not.toHaveBeenCalled();
    expect(session.waitForPaint).not.toHaveBeenCalled();
  });

  it('never retries a content failure or ignores an unanswered retry', () => {
    const session = setup();
    session.waitForPaint.mockImplementation(() => {
      throw new Error('Missing image');
    });
    expect(() => navigateVisualStory(session)).toThrow('Missing image');
    expect(session.runFlow).not.toHaveBeenCalled();
    session.waitForPaint.mockImplementation(() => {
      throw new StoryReadyTimeout();
    });
    expect(() => navigateVisualStory(session)).toThrow(StoryReadyTimeout);
    expect(session.runFlow).toHaveBeenCalledOnce();
  });

  it('opens each modal after a clean root and checks a fresh paint even on the first shot', () => {
    const session = setup();
    navigateVisualStory({ ...session, cppNavigation: 'restart' });
    expect(session.restart).toHaveBeenCalledBefore(session.openUrl);
    expect(session.waitForPaint).toHaveBeenCalledWith(123);
    const first = setup();
    navigateVisualStory({ ...first, cppNavigation: 'prime' });
    expect(first.openUrl).not.toHaveBeenCalled();
    expect(first.restart).not.toHaveBeenCalled();
    expect(first.runFlow).toHaveBeenCalledOnce();
    expect(first.waitForPaint).toHaveBeenCalledWith(123);
  });

  it('keeps normal iOS and Android navigation on Maestro', () => {
    for (const overrides of [{ cppNavigation: undefined }, { orientation: undefined }]) {
      const session = { ...setup(), ...overrides };
      expect(navigateVisualStory(session)).toBe(123);
      expect(session.openUrl).not.toHaveBeenCalled();
      expect(session.runFlow).toHaveBeenCalledOnce();
      expect(session.waitForPaint).toHaveBeenCalledWith(undefined);
    }
  });
});
