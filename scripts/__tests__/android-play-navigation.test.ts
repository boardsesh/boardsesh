import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import { navigateVisualStory, readVisualStoryCaptures } from '../lib/mobile-visual-stories';

vi.mock('node:child_process', async (original) => ({
  ...(await original<typeof import('node:child_process')>()),
  spawnSync: vi.fn(),
}));

function session() {
  return {
    playDevice: 'emulator-5554',
    appId: 'com.boardsesh.app.dev',
    directory: '.',
    storyId: 'player--tension',
    route: (shot: number) =>
      `dev/stories/player--tension?theme=dark&variant=material&renderMode=aura&shot=${shot}&locale=en-US`,
    openUrl: vi.fn(),
    runFlow: vi.fn(),
    restart: vi.fn(),
    waitForPaint: vi.fn(),
  };
}

afterEach(() => {
  vi.resetAllMocks();
});

describe('Google Play captures', () => {
  it('targets the dev client and waits for the exact shot without Maestro', () => {
    vi.mocked(spawnSync).mockReturnValue({
      status: 0,
      stderr: '',
      stdout: 'Starting',
      pid: 1,
      signal: null,
      output: [],
    });
    const request = session();
    const shot = navigateVisualStory(request);
    expect(spawnSync).toHaveBeenCalledWith(
      'adb',
      [
        '-s',
        'emulator-5554',
        'shell',
        `am start -a android.intent.action.VIEW -d 'com.boardsesh.app://${request.route(shot)}' -p com.boardsesh.app.dev`,
      ],
      expect.objectContaining({ timeout: 15000 }),
    );
    expect(request.waitForPaint).toHaveBeenCalledWith(shot);
    expect(request.runFlow).not.toHaveBeenCalled();
  });
  it('rejects unsafe shell input before opening the story', () => {
    expect(() => navigateVisualStory({ ...session(), route: () => "dev/stories/foo?shot=1'" })).toThrow(
      /Invalid Android/,
    );
    expect(spawnSync).not.toHaveBeenCalled();
  });
  it.each([0, 1])('rejects intent errors with exit code %i', (status) => {
    vi.mocked(spawnSync).mockReturnValue({
      status,
      stderr: 'Error: Activity not started',
      stdout: '',
      pid: 1,
      signal: null,
      output: [],
    });
    const request = session();
    expect(() => navigateVisualStory(request)).toThrow(/Activity not started/);
    expect(request.waitForPaint).not.toHaveBeenCalled();
  });
  it('shows the workout options and captures modal sheets last', () => {
    const views = readVisualStoryCaptures('packages/mobile/.maestro/app-store-android.yaml', 'android-store');
    expect(views.find((v) => v.name === '05-workout-generator')?.storyId).toBe('workout-generator--options');
    expect(views.slice(-2).map((v) => v.storyId)).toEqual(['wall-status--connected', 'queue-sheet--up-next']);
  });
});

it('uploads the requested flow instead of the checked-in Play set for onboarding', () => {
  const workflow = parse(readFileSync('.github/workflows/mobile-screenshots-android.yml', 'utf8'));
  const upload = workflow.jobs.android.steps.find(
    (step: { name: string }) => step.name === 'Upload screenshots artifact',
  );
  expect(upload.with.path).toContain("inputs.flow == 'onboarding' && 'app-stores/onboarding/google/screenshots/**'");
  expect(upload.with['if-no-files-found']).toBe('error');
});
