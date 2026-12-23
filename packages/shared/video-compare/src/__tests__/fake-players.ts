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
  /** When a command takes effect, like a decoder that needs a moment. */
  pending: { due: number; command: PlayerCommand }[];
};

type Behaviour = {
  seconds: Record<Side, number>;
  /** How long a seek or a start takes on each player. */
  latency?: Record<Side, number>;
  reportEvery?: number;
};

/** Two imperfect players on a virtual clock, driven only by the engine's commands. */
export class FakePair {
  now = 0;
  state: PlaybackState;
  readonly log: PlayerCommand[] = [];
  readonly players: Record<Side, FakePlayer>;
  private readonly tick = 0.005;
  private nextReport = 0;

  constructor(
    readonly timeline: Timeline,
    private readonly behaviour: Behaviour,
  ) {
    const player = (): FakePlayer => ({ at: 0, rate: 1, playing: false, pending: [] });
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
      this.now += this.tick;
      SIDES.forEach((side) => this.move(side));
      if (this.now >= this.nextReport) {
        this.nextReport = this.now + (this.behaviour.reportEvery ?? 0.05);
        SIDES.forEach((side) => this.send({ type: 'time', side, at: this.players[side].at }));
      }
      onTick?.();
    }
  }

  private obey(commands: PlayerCommand[]) {
    for (const command of commands) {
      this.log.push(command);
      const latency = command.run === 'pause' ? 0 : (this.behaviour.latency?.[command.side] ?? 0);
      this.players[command.side].pending.push({ due: this.now + latency, command });
    }
  }

  private move(side: Side) {
    const player = this.players[side];
    const due = player.pending.filter((pending) => pending.due <= this.now);
    player.pending = player.pending.filter((pending) => pending.due > this.now);
    for (const { command } of due) {
      if (command.run === 'seek') {
        player.at = command.to;
      } else {
        player.playing = command.run === 'play';
        player.rate = command.run === 'play' ? command.rate : player.rate;
      }
    }
    if (player.playing) {
      player.at = Math.min(this.behaviour.seconds[side], player.at + this.tick * player.rate);
    }
  }
}
