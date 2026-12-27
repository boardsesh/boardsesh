import { act } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { vi } from 'vitest';

type Report = { currentTime: number; bufferedPosition: number; status: string; isPlaying: boolean };
type ReadOptions = { maxBufferBytes?: number; preferredForwardBufferDuration?: number };
type Listener = (report: Report) => void;
/** A file, or a stream with what the player has to know about it. */
type Source = string | { uri: string };
const uriOf = (source: Source) => (typeof source === 'string' ? source : source.uri);

/** An `expo-video` player that a test loads, moves and breaks by hand. */
class FakePlayer {
  status = 'loading';
  duration = 0;
  playing = false;
  playbackRate = 1;
  muted = false;
  scrubbingModeOptions = { scrubbingModeEnabled: false };
  audioMixingMode = 'auto';
  /** How far it has read. */
  bufferedPosition = 0;
  /** Every limit in seconds it was given on how far it reads ahead, and the one on the size of its picture. */
  readsAhead: (number | undefined)[] = [];
  maxResolution: { width: number; height: number } | undefined;
  /** The phone has it back. */
  released = false;
  generateThumbnailsAsync = async (_times: number[]): Promise<unknown[]> => [];
  private reads: ReadOptions | null = null;
  private at = 0;
  private chasing = 0;
  private readonly listeners = new Map<string, Set<Listener>>();

  constructor(public source: Source) {
    players.push(this);
  }

  get currentTime() {
    return this.at;
  }

  /** Like the seeker on iOS, which skips a second seek in a row to one moment while scrubbing. */
  set currentTime(to: number) {
    if (this.scrubbingModeOptions.scrubbingModeEnabled) {
      if (to === this.chasing) {
        return;
      }
      this.chasing = to;
    }
    this.at = to;
  }

  /** What the app asked for. Null is what the player does by itself. */
  get bufferOptions(): ReadOptions | null {
    return this.reads;
  }

  set bufferOptions(options: ReadOptions) {
    this.reads = options;
    this.readsAhead.push(options.preferredForwardBufferDuration);
  }

  get heard() {
    return [...this.listeners.values()].some((listeners) => listeners.size > 0);
  }

  play() {
    this.playing = true;
  }

  pause() {
    this.playing = false;
  }

  addListener(event: string, listener: Listener) {
    const known = this.listeners.get(event) ?? new Set();
    this.listeners.set(event, known.add(listener));
    return { remove: () => known.delete(listener) };
  }

  emit(event: string) {
    const { currentTime, bufferedPosition, status, playing } = this;
    this.listeners
      .get(event)
      ?.forEach((listener) => listener({ currentTime, bufferedPosition, status, isPlaying: playing }));
  }
}

/** Every player made since the test emptied this. */
export const players: FakePlayer[] = [];
/** The ones this phone has right now. */
export const alive = () => players.filter(({ released }) => !released);
/** The most players there were at once, counted each time one is made. */
export async function mostWhile(run: () => void | Promise<void>): Promise<number> {
  let most = 0;
  const made = players.push.bind(players);
  const push = vi.spyOn(players, 'push').mockImplementation((...added) => {
    const length = made(...added);
    most = Math.max(most, alive().length);
    return length;
  });
  await run();
  push.mockRestore();
  return most;
}

/** Stands in for the `expo-video` module. */
export const expoVideo = {
  // Like the real one: a new source goes into the same player, which still tells about the old one until it has loaded.
  useVideoPlayer: (source: Source, setup: (player: FakePlayer) => void) => {
    const [player] = useState(() => {
      const made = new FakePlayer(source);
      setup(made);
      return made;
    });
    useEffect(() => {
      player.source = source;
    }, [player, source]);
    useEffect(
      // Not at once: the real one waits for the cleanups of everybody else.
      () => () => void Promise.resolve().then(() => (player.released = true)),
      [player],
    );
    return player;
  },
  VideoView: () => null,
};

export function newest(file: string): FakePlayer {
  const player = players.filter(({ source }) => uriOf(source).endsWith(file)).at(-1);
  if (!player) {
    throw new Error(`no player for ${file}`);
  }
  return player;
}

/** Reports from a player, one after the other. */
export const reports = (file: string, ...times: number[]) =>
  act(() => {
    times.forEach((at) => {
      newest(file).currentTime = at;
      newest(file).emit('timeUpdate');
    });
  });

export const becomes = (file: string, status: 'readyToPlay' | 'error', duration = 20) =>
  act(() => {
    Object.assign(newest(file), { status, duration });
    newest(file).emit('statusChange');
  });
