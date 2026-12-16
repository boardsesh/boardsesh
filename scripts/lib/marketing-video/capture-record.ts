import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type ServerResponse } from 'node:http';
import { setTimeout as wait } from 'node:timers/promises';
import { readCaptureLogs } from '../capture-readiness-logs';
import { resolveMediaBinary } from '../help-clips';
import { guardSimulatorCommand } from '../ios-simulator-lease';
import { findStoryLogEvent } from '../mobile-stories';
import type { ReadyStory } from '../mobile-visual-stories';
import { buildScreenrecordArgs, isScreenrecordStartedLine, screenrecordRemotePath } from '../showcase-video/android';
import { isRecordingStartedLine } from '../showcase-video/record';
import { sceneFrames, VIDEO_FPS, type AppScene } from './project';

/** A request from the painted story waits here until native recording starts.
 * The isolated iOS simulator uses host loopback. Android forwards this one port. */
export async function openPlaybackGate() {
  let nextShot: number | undefined;
  let waiting: ServerResponse | undefined;
  const server = createServer((request, response) => {
    if (request.method !== 'GET' || !nextShot || request.url !== '/play/' + nextShot) {
      response.writeHead(404).end();
      return;
    }
    waiting?.writeHead(409).end();
    waiting = response;
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Cannot start the story playback server');
  }
  return {
    port: address.port,
    arm(shot: number) {
      nextShot = shot;
    },
    async play() {
      const deadline = Date.now() + 4_000;
      while (!waiting && Date.now() < deadline) {
        await wait(20);
      }
      if (!waiting || waiting.destroyed) {
        throw new Error('The app did not request its recording cue');
      }
      waiting.writeHead(200, { 'Cache-Control': 'no-store' }).end('play');
      waiting = undefined;
      nextShot = undefined;
    },
    close() {
      server.close();
      server.closeAllConnections();
    },
  };
}

function started(child: ChildProcess, matches: (line: string) => boolean) {
  return new Promise<number>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Native recorder did not report startup')), 10_000);
    const check = (chunk: Buffer) => {
      if (matches(chunk.toString('utf8'))) {
        clearTimeout(timer);
        resolve(Date.now());
      }
    };
    child.stdout?.on('data', check);
    child.stderr?.on('data', check);
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once('close', () => {
      clearTimeout(timer);
      reject(new Error('Native recorder exited during startup'));
    });
  });
}

export function verifyPlayback(logs: string, story: string, shot: number) {
  const event = findStoryLogEvent(logs, story);
  if (event?.kind !== 'ready' || !new RegExp(`\\[stories\\] playing ${shot}(?![0-9])`).test(logs)) {
    throw new Error('Story playback failed for ' + story);
  }
}

/** MP4 reports the encoded frame count even if a short input ended before
 * ffmpeg reached its requested frame limit. Never cache an incomplete take. */
export function verifyTake(path: string, scene: AppScene) {
  const count = execFileSync(
    resolveMediaBinary('ffprobe'),
    ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=nb_frames', '-of', 'csv=p=0', path],
    { encoding: 'utf8' },
  ).trim();
  if (Number(count) !== sceneFrames(scene)) {
    throw new Error(`Recording of ${scene.story} has ${count || 'no'} frames. Expected ${sceneFrames(scene)}.`);
  }
}

/** A remounted chart resets on the first UI frame after the cue. Discard
 * the old, fully drawn chart even when the simulator takes several frames to
 * apply that change. Bound detection to startup so later cuts stay intact. */
function firstFrame(input: string, lead: number): number {
  const transition = execFileSync(
    resolveMediaBinary('ffmpeg'),
    [
      '-nostdin',
      '-v',
      'error',
      '-t',
      String(lead + 0.4),
      '-i',
      input,
      '-vf',
      "scale=320:-2,select='gt(scene,0.02)',metadata=mode=print:file=-",
      '-frames:v',
      '1',
      '-f',
      'null',
      '-',
    ],
    { encoding: 'utf8' },
  );
  const reset = /pts_time:([\d.]+)/.exec(transition);
  return Math.ceil((reset ? Number(reset[1]) : lead) * VIDEO_FPS);
}

/** Screen recorders emit variable frame rates and can stop writing on a static
 * page. Remove the encoder lead-in and hold the last frame through the cut. */
export function trimTake(input: string, output: string, scene: AppScene, lead: number) {
  const frames = sceneFrames(scene);
  const filters = [
    'tpad=stop_mode=clone:stop_duration=' + (lead + scene.duration + 1),
    'fps=' + VIDEO_FPS,
    'trim=start_frame=' + firstFrame(input, lead),
    'setpts=PTS-STARTPTS',
  ];
  execFileSync(resolveMediaBinary('ffmpeg'), [
    '-nostdin',
    '-v',
    'error',
    '-xerror',
    '-i',
    input,
    '-vf',
    filters.join(','),
    '-frames:v',
    String(frames),
    '-an',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-preset',
    'veryfast',
    '-crf',
    '17',
    output,
  ]);
  verifyTake(output, scene);
}

export async function recordStory(
  story: ReadyStory,
  scene: AppScene,
  output: string,
  gate: Awaited<ReturnType<typeof openPlaybackGate>>,
) {
  gate.arm(story.shot);
  const ios = scene.platform === 'ios';
  const file = output + '.raw.mp4';
  const remote = screenrecordRemotePath(randomUUID(), 0);
  const args = ios
    ? ['simctl', 'io', story.deviceId, 'recordVideo', '--codec', 'h264', '--force', file]
    : buildScreenrecordArgs(story.deviceId, remote, Math.ceil(scene.duration) + 3);
  if (ios) {
    guardSimulatorCommand('xcrun', args, process.cwd());
  }
  const child = spawn(ios ? 'xcrun' : 'adb', args, { stdio: ['ignore', 'pipe', 'pipe'] });
  const exit = new Promise<number | null>((resolve) => child.once('close', resolve));
  const adb = (...command: string[]) => execFileSync('adb', ['-s', story.deviceId, ...command], { timeout: 30_000 });
  try {
    const start = await started(child, ios ? isRecordingStartedLine : isScreenrecordStartedLine);
    // Android reports encoder configuration slightly before the first frame.
    if (!ios) {
      await wait(400);
    }
    await gate.play();
    const cue = Date.now();
    await wait(scene.duration * 1_000 + 500);
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error('The native recorder stopped before the end of ' + scene.story);
    }
    if (ios) {
      child.kill('SIGINT');
    }
    // adb shell screenrecord finalizes the file at its own time limit.
    const status = await Promise.race([
      exit,
      wait(20_000, null, { ref: false }).then(() => {
        throw new Error('Native recording failed to finish');
      }),
    ]);
    if (status !== 0) {
      throw new Error('Native recording failed with status ' + status);
    }
    verifyPlayback(readCaptureLogs(story.logs), scene.story, story.shot);
    if (!ios) {
      adb('pull', remote, file);
    }
    trimTake(file, output, scene, (cue - start) / 1_000);
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL');
    }
    if (!ios) {
      adb('shell', 'rm', '-f', remote);
    }
  }
}
