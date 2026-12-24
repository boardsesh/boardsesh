import {
  openAt,
  playheadOf,
  SIDES,
  step,
  type PlaybackEvent,
  type PlaybackState,
  type PlayerCommand,
  type Side,
  type Timeline,
} from '../index';

type FakePlayer = {
  at: number;
  rate: number;
  playing: boolean;
  /** Stopped at the end of its file. Like the real ones, it needs a seek before it plays again. */
  out: boolean;
  /** Commands in the order they were given, each taking effect after the one before it. */
  queue: { due: number; command: PlayerCommand }[];
  nextReport: number;
};

type Behaviour = {
  /** Where each file really ends, which can be short of the length it states. */
  seconds: Record<Side, number>;
  /**
   * `ios` reports while it plays, once more where it stopped, and on landing after a seek.
   * `android` reports all the time, except while a seek is still loading.
   */
  kind?: 'ios' | 'android';
  /** How long a seek or a start takes on each player. */
  latency?: Record<Side, number>;
  reportEvery?: number;
  /** When the app is too busy to listen. Reports pile up and arrive together. */
  busy?: readonly (readonly [number, number])[];
};

const TICK = 0.005;

/** Two imperfect players on a virtual clock, driven only by the engine's commands. */
export class FakePair {
  now = 0;
  state: PlaybackState;
  readonly log: PlayerCommand[] = [];
  readonly players: Record<Side, FakePlayer>;
  private inbox: PlaybackEvent[] = [];

  constructor(
    readonly timeline: Timeline,
    private readonly behaviour: Behaviour,
  ) {
    const player = (): FakePlayer => ({ at: 0, rate: 1, playing: false, out: false, queue: [], nextReport: 0 });
    this.players = { a: player(), b: player() };
    const opened = openAt(timeline, 0);
    this.state = opened.state;
    this.obey(opened.commands);
  }

  get playhead() {
    return playheadOf(this.timeline, this.state);
  }

  send(event: PlaybackEvent) {
    const next = step(this.timeline, this.state, event);
    this.state = next.state;
    this.obey(next.commands);
  }

  run(seconds: number, onTick?: () => void) {
    const until = this.now + seconds;
    while (this.now < until) {
      this.now += TICK;
      SIDES.forEach((side) => this.move(side));
      if (!this.behaviour.busy?.some(([from, to]) => this.now >= from && this.now < to)) {
        const arrivedMeanwhile = this.inbox;
        this.inbox = [];
        arrivedMeanwhile.forEach((event) => this.send(event));
      }
      onTick?.();
    }
  }

  private obey(commands: PlayerCommand[]) {
    for (const command of commands) {
      this.log.push(command);
      const { queue } = this.players[command.side];
      const latency = command.run === 'pause' ? 0 : (this.behaviour.latency?.[command.side] ?? 0);
      queue.push({ due: Math.max(this.now + latency, queue.at(-1)?.due ?? 0), command });
    }
  }

  private report(side: Side) {
    const { players, behaviour, inbox, now } = this;
    inbox.push({ type: 'time', side, at: players[side].at });
    players[side].nextReport = now + (behaviour.reportEvery ?? 0.05);
  }

  private move(side: Side) {
    const player = this.players[side];
    const ios = this.behaviour.kind !== 'android';
    while (player.queue[0]?.due <= this.now) {
      const { command } = player.queue.splice(0, 1)[0];
      if (command.run === 'seek') {
        player.at = Math.min(command.to, this.behaviour.seconds[side]);
        player.out = false;
        this.report(side);
      } else if (command.run === 'pause') {
        if (ios && player.playing) {
          this.report(side);
        }
        player.playing = false;
      } else {
        player.playing = !player.out;
        player.rate = command.rate;
      }
    }
    if (player.playing) {
      player.at += TICK * player.rate;
      if (player.at >= this.behaviour.seconds[side]) {
        Object.assign(player, { at: this.behaviour.seconds[side], playing: false, out: true });
        this.report(side);
        this.inbox.push({ type: 'finished', side });
      }
    }
    const loading = player.queue.some(({ command }) => command.run === 'seek');
    if (this.now >= player.nextReport && (ios ? player.playing : !loading)) {
      this.report(side);
    }
  }
}
