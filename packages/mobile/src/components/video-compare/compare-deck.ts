import { frameSecondsOf } from './frames';
import { fileTime } from './player-trim';
import {
  loopAround,
  openAt,
  playheadFor,
  playheadOf,
  SIDES,
  step,
  waitingSide,
  type PlaybackEvent,
  type PlaybackState,
  type PlaybackStep,
  type PlayerCommand,
  type Side,
  type Timeline,
} from '@boardsesh/video-compare';

/** A seek that has not been reported by now landed where the player already was. */
export const SEEK_PATIENCE_MS = 1000;

/** The parts of an expo-video player the deck uses. */
export type DeckPlayer = {
  videoTrack?: { frameRate: number | null } | null;
  currentTime: number;
  playbackRate: number;
  play: () => void;
  pause: () => void;
};

export type DeckView = {
  phase: PlaybackState['phase'];
  waiting: Side | null;
  rate: number;
  loop: PlaybackState['loop'];
  /** The lined-up move the videos are stopped on, as its place in the list. */
  dot: number | null;
  /** Whole seconds, for the clock under the scrubber. */
  elapsed: number;
};

/** Half a frame. Frames never land exactly on a time. */
const ON_THE_DOT = 0.02;

/** Where a deck is, and where a new one starts. */
export type Opening = { at: number; rate: number; loop?: PlaybackState['loop'] };
export const FROM_THE_START: Opening = { at: 0, rate: 1 };
/** What a deck shows before its videos are there. */
export const viewAt = ({ at, rate }: Opening): DeckView => ({
  phase: 'paused',
  waiting: null,
  rate,
  loop: null,
  dot: null,
  elapsed: Math.floor(at),
});
/** Closer to the end than this, play starts over from the beginning. */
const NOTHING_LEFT = 0.1;

type DeckListener = {
  /** Every report. `steady` is false when the playhead jumped or stands still. `rate` is the speed they chose. */
  onClock: (playhead: number, steady: boolean, rate: number) => void;
  /** Only when something a climber can read has changed. */
  onView: (view: DeckView) => void;
};

/** Two players on one clock. The rules live in `@boardsesh/video-compare`; this carries its commands out. */
export class CompareDeck {
  private timeline: Timeline | null = null;
  private state: PlaybackState | null = null;
  private view: DeckView | null = null;
  private patience: ReturnType<typeof setTimeout> | null = null;
  /** Has the players while it is there. This deck keeps its place. */
  private previewing: CompareDeck | null = null;
  /** Where it goes on from: its opening, or where it last stood by. A loop belongs to the line-up it was made on. */
  private rested: Opening & { timeline?: Timeline };

  constructor(
    /** With only one player, the engine sees the other climber as already done. */
    private readonly players: Partial<Record<Side, DeckPlayer>>,
    private readonly listener: DeckListener,
    /** Nothing plays before the first `load`, but this is already where it is. */
    opening: Opening = FROM_THE_START,
  ) {
    this.rested = opening;
  }

  /**
   * Starts on a new line-up, paused, once the videos are loaded. A deck that was
   * already going stays on the frame it shows. A new one opens at `first`, and
   * goes on looping when it rested on the same line-up and opens inside the loop.
   */
  load(timeline: Timeline, first: Opening = FROM_THE_START) {
    this.endPreview();
    const { state } = this;
    const leg = state && this.timeline?.legs[state.leg];
    const kept = leg && this.playhead > 0 ? playheadFor(timeline, leg.leader, state.time[leg.leader]) : 0;
    this.timeline = timeline;
    this.view = null;
    this.carryOut(openAt(timeline, state ? kept : first.at, state?.rate ?? first.rate));
    const { loop = null, timeline: madeOn = timeline } = this.rested;
    if (!state && loop && madeOn === timeline && first.at >= loop[0] && first.at <= loop[1]) {
      this.send({ type: 'loop', loop });
    }
  }

  send(event: PlaybackEvent) {
    if (this.previewing) {
      this.previewing.send(event);
    } else if (this.timeline && this.state) {
      this.carryOut(step(this.timeline, this.state, event));
    }
  }

  get playhead(): number {
    return this.timeline && this.state ? playheadOf(this.timeline, this.state) : this.rested.at;
  }

  get rate(): number {
    return this.state?.rate ?? this.rested.rate;
  }

  /** All a new deck needs to go on from here. */
  get place(): Opening {
    return { at: this.playhead, rate: this.rate, loop: this.state ? this.state.loop : this.rested.loop };
  }

  /** Whether it has any use for what the players report. Not before the first `load`, nor on stand-by. */
  get listens(): boolean {
    return this.previewing !== null || this.state !== null;
  }

  /** Whether this player was told to play and has not been stopped since. */
  expects(side: Side): boolean {
    return this.previewing?.expects(side) ?? this.state?.going[side] ?? false;
  }

  toggle = () => this.send({ type: this.state?.phase === 'running' ? 'pause' : 'play' });
  /** Plays on from here. At the very end it stays there. */
  playOn = () => {
    if (this.timeline && this.timeline.total - this.playhead > NOTHING_LEFT) {
      this.send({ type: 'play' });
    }
  };
  pause = () => this.send({ type: 'pause' });
  seek = (to: number) => this.send({ type: 'seek', to });
  setRate = (rate: number) => this.send({ type: 'rate', rate });

  /** Track metadata can arrive after loading. Step by the fastest track so neither side skips frames. */
  stepFrame = (direction: -1 | 1) => {
    const { a, b } = this.players;
    const frame = a && b ? Math.min(frameSecondsOf(a), frameSecondsOf(b)) : frameSecondsOf(a ?? b ?? {});
    this.nudge(direction * frame);
  };

  /** Moves the clock by hand, in seconds. */
  nudge = (seconds: number) => {
    this.pause();
    this.seek(this.playhead + seconds);
  };

  toggleLoop = () => {
    if (this.timeline && this.state) {
      this.send({ type: 'loop', loop: this.state.loop ? null : loopAround(this.timeline, this.playhead) });
    }
  };

  /** Hands both players over, paused, and ignores what they report until the next `load`. */
  standBy() {
    this.pause();
    this.rested = { ...this.place, timeline: this.timeline ?? undefined };
    this.dispose();
  }

  /**
   * Plays another clock over and over, while on stand-by. Where this
   * deck goes on from, its speed and its loop stay as they were.
   */
  preview(timeline: Timeline, rate: number, onStopped: () => void) {
    this.endPreview();
    const deck = new CompareDeck(
      this.players,
      {
        onClock: () => {},
        onView: ({ phase }) => {
          if (phase !== 'running' && this.previewing === deck) {
            onStopped();
          }
        },
      },
      { at: 0, rate, loop: [0, timeline.total] },
    );
    deck.load(timeline, deck.place);
    // From here on, so its opening on pause doesn't count as a stop.
    this.previewing = deck;
    deck.send({ type: 'play' });
  }

  endPreview() {
    const { previewing } = this;
    this.previewing = null;
    previewing?.pause();
    previewing?.dispose();
  }

  dispose() {
    this.previewing?.dispose();
    this.previewing = null;
    this.stopWaiting();
    this.timeline = null;
    this.state = null;
  }

  private carryOut({ state, commands }: PlaybackStep) {
    if (!this.timeline) {
      return;
    }
    this.state = state;
    commands.forEach((command) => this.tell(command));
    const seeking = SIDES.some((side) => state.seeking[side] !== null);
    if (!seeking) {
      this.stopWaiting();
    } else if (commands.some((command) => command.run === 'seek')) {
      this.stopWaiting();
      this.patience = setTimeout(() => this.send({ type: 'seeksDone' }), SEEK_PATIENCE_MS);
    }

    const { playhead } = this;
    this.listener.onClock(playhead, state.phase === 'running' && !seeking, state.rate);
    const dot = this.timeline.dots.findIndex((time) => Math.abs(time - playhead) < ON_THE_DOT);
    const view: DeckView = {
      phase: state.phase,
      waiting: waitingSide(this.timeline, state),
      rate: state.rate,
      loop: state.loop,
      dot: state.phase === 'running' || dot === -1 ? null : dot,
      elapsed: Math.floor(playhead + 0.001),
    };
    if ((Object.keys(view) as (keyof DeckView)[]).some((key) => view[key] !== this.view?.[key])) {
      this.view = view;
      this.listener.onView(view);
    }
    // Nobody plays the missing climber's part, so what they are told is done at once.
    for (const command of commands) {
      if (command.run === 'seek' && !this.players[command.side]) {
        this.send({ type: 'time', side: command.side, at: command.to });
      }
    }
  }

  private tell(command: PlayerCommand) {
    const player = this.players[command.side];
    if (!player) {
      return;
    }
    if (command.run === 'pause') {
      player.pause();
    } else if (command.run === 'seek') {
      player.currentTime = fileTime(player, command.to);
    } else {
      player.play();
      // After play(): on iOS, setting the rate of a paused player starts it.
      if (player.playbackRate !== command.rate) {
        player.playbackRate = command.rate;
      }
    }
  }

  private stopWaiting() {
    if (this.patience) {
      clearTimeout(this.patience);
      this.patience = null;
    }
  }
}
