import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { commandExists } from '../lib/exec';
import { resolveMediaBinary } from '../lib/help-clips';
import { captureSourceHash, storyTakes } from '../lib/marketing-video/capture';
import { openPlaybackGate, trimTake, verifyPlayback, verifyTake } from '../lib/marketing-video/capture-record';
import type { AppScene, Project } from '../lib/marketing-video/project';

const story = 'year-recap-player--top-board';
const ios: AppScene = { type: 'app', story, platform: 'ios', duration: 5 };
const project: Project = {
  id: 'recap',
  format: 'reel',
  dir: 'recap',
  assets: {},
  scenes: [{ type: 'title', text: 'My year', duration: 1 }, ios, { ...ios, platform: 'android' }, ios],
};

describe('marketing app captures', () => {
  it('records each matching scene once and preserves original indices across mixed scenes', () => {
    const iosTakes = storyTakes(project, 'ios', 'revision');
    const androidTakes = storyTakes(project, 'android', 'revision');
    expect([...iosTakes.values()]).toEqual([[1, 3]]);
    expect([...androidTakes.values()]).toEqual([[2]]);
    expect([...iosTakes.keys()]).not.toEqual([...androidTakes.keys()]);
  });

  it('shares a take across caption and music edits but invalidates it for source, story or duration edits', () => {
    const key = (config: Project, source = 'a') => [...storyTakes(config, 'ios', source).keys()][0];
    expect(key({ ...project, music: 'sound.mp3', instagram: { postId: 'x', caption: 'New', shareToFeed: true } })).toBe(
      key(project),
    );
    expect(key(project, 'b')).not.toBe(key(project));
    expect(key({ ...project, scenes: [{ ...ios, duration: 3 }] })).not.toBe(key(project));
    expect(key({ ...project, scenes: [{ ...ios, story: 'climbs--populated' }] })).not.toBe(key(project));
  });

  it('rejects stale playback, missing readiness and errors even after a valid cue', () => {
    const logs = `[stories] ready ${story}\n[stories] playing 101`;
    expect(() => verifyPlayback(logs, story, 101)).not.toThrow();
    expect(() => verifyPlayback(logs, story, 10)).toThrow('playback failed');
    expect(() => verifyPlayback(logs, 'other', 101)).toThrow('playback failed');
    expect(() => verifyPlayback(logs + '\n[stories] error root failed', story, 101)).toThrow('playback failed');
  });

  it('invalidates local takes for unstaged renderer, schema, and recorder changes', () => {
    const dir = mkdtempSync(join(tmpdir(), 'video-local-'));
    try {
      execFileSync('git', ['init', '--quiet'], { cwd: dir });
      writeFileSync(join(dir, 'package.json'), '{}');
      let previous = captureSourceHash(dir);
      for (const path of ['packages/board-renderer', 'packages/shared-schema', 'scripts']) {
        mkdirSync(join(dir, path), { recursive: true });
        const file = join(dir, path, path === 'scripts' ? 'marketing-video-record.ts' : 'index.ts');
        writeFileSync(file, 'version 1');
        expect(captureSourceHash(dir)).not.toBe(previous);
        previous = captureSourceHash(dir);
        writeFileSync(file, 'version 2');
        expect(captureSourceHash(dir)).not.toBe(previous);
        previous = captureSourceHash(dir);
      }
      writeFileSync(join(dir, 'video.toml'), '[instagram]');
      expect(captureSourceHash(dir)).toBe(previous);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('only releases the requested shot when the native recorder is running', async () => {
    const gate = await openPlaybackGate();
    try {
      gate.arm(1234);
      const url = `http://127.0.0.1:${gate.port}/play/`;
      expect((await fetch(url + '123')).status).toBe(404);
      const playback = fetch(url + '1234');
      await gate.play();
      expect(await (await playback).text()).toBe('play');
      expect((await fetch(url + '1234')).status).toBe(404);
    } finally {
      gate.close();
    }
  });

  const ffmpeg = resolveMediaBinary('ffmpeg');
  const ffprobe = resolveMediaBinary('ffprobe');
  it.skipIf(!commandExists(ffmpeg) || !commandExists(ffprobe)).each([0.08, 0.32])(
    'starts on the new chart when the reset is delayed by %ss',
    (delay) => {
      const dir = mkdtempSync(join(tmpdir(), 'video-reset-'));
      try {
        const raw = join(dir, 'raw.mp4');
        const final = join(dir, 'final.mp4');
        // The white reset lasts only 80 ms. A fixed trim will start on either
        // the old black frame or the following grey frame in at least one case.
        execFileSync(ffmpeg, [
          '-v',
          'error',
          '-f',
          'lavfi',
          '-i',
          `color=black:s=64x96:d=${delay}[old];color=white:s=64x96:d=0.08[cue];color=gray:s=64x96:d=1[next];[old][cue][next]concat=n=3:v=1:a=0`,
          raw,
        ]);
        trimTake(raw, final, { ...ios, duration: 0.5 }, 0.01);
        const pixels = execFileSync(ffmpeg, [
          '-v',
          'error',
          '-i',
          final,
          '-frames:v',
          '1',
          '-pix_fmt',
          'gray',
          '-f',
          'rawvideo',
          '-',
        ]);
        expect(pixels[0]).toBeGreaterThan(245);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );

  it.skipIf(!commandExists(ffmpeg) || !commandExists(ffprobe))(
    'fills a static recording to the exact cut after the lead-in',
    () => {
      const dir = mkdtempSync(join(tmpdir(), 'video-capture-'));
      try {
        const raw = join(dir, 'raw.mp4');
        const final = join(dir, 'final.mp4');
        execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=blue:size=64x96:duration=0.5', raw]);
        trimTake(raw, final, { ...ios, duration: 1.5 }, 0.1);
        expect(() => verifyTake(final, ios)).toThrow('45 frames. Expected 150');
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});
