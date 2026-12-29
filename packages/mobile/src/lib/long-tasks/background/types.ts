import type { TaskKind, TaskRecord, Words } from '@boardsesh/long-tasks';
import type { TFunction } from 'i18next';
import type { ActionKind, Transfer, WorkHandle } from '../../background-work/share-work';

/** Reads the words of every kind: `video` ones by their key alone, the others with their namespace. */
export type CardT = TFunction<['video', 'common', 'boards']>;

type Subscribe = (listener: () => void) => () => void;

/** A message about work that ended. Settles once the phone has it. */
export type Message = () => void | Promise<void>;

/** One kind of task that may keep the app running, with a place of its own on the shared card. */
export type BackgroundKind = {
  readonly kind: TaskKind;
  readonly work: Pick<WorkHandle, 'isAvailable' | 'begin' | 'update' | 'end' | 'onExpired' | 'onAction'>;
  /** Null for words of another kind, or of an older version. */
  readonly words: (t: CardT, words: Words) => string | null;
  /** The card's button for this kind, as a verb with what it is about. Null: no button for that. */
  readonly button: (tCommon: TFunction<'common'>, action: ActionKind) => string | null;
  /** What the card's line says in place of the number, for as long as it isn't null. */
  readonly line?: (t: CardT) => string | null;
  /**
   * Hears when the climber asked for this work. Leave it out only when nothing but a tap ever starts it. With it, work
   * that goes on by itself after a relaunch never asks for the card, and a tap asks again after a stop.
   */
  readonly asked?: Subscribe;
  /** Whether it comes further without the climber. Left out: what the state says (`movesByItself`). */
  readonly isMoving?: (record: TaskRecord) => boolean;
  /** The task as the card has it, where that is less than the row: what goes on without the app is no part of it. */
  readonly forCard?: (record: TaskRecord) => TaskRecord;
  /** How far it is for the card, where the row can't say it: a card that stands still may be ended by iOS. */
  readonly fraction?: (record: TaskRecord) => number;
  /** Hears what `fraction` and `isMoving` read, where the record doesn't change with it. */
  readonly changes?: readonly Subscribe[];
  /** What is sent or fetched, for Android. Undefined while it works on the phone itself. */
  readonly transfer?: () => Transfer | undefined;
  /** Before each request to the system. */
  readonly onBegin?: () => void;
  /** Whether it went well, once nothing moves any more. Left out: every task that was on the card is done. */
  readonly hasSucceeded?: () => boolean;
  /** Hands over what to tell a climber who is away. The card stays until the phone has it. */
  readonly notices?: (say: (message: Message) => void) => () => void;
  /** The climber is back in the app, or another one signed in. */
  readonly onReturn?: () => void;
};

export type AppInFront = {
  /** On the screen, with nothing of the phone's own over it: the only place a request may come from. */
  readonly isFront: () => boolean;
  /** In another app or locked. */
  readonly isAway: () => boolean;
  readonly subscribe: Subscribe;
};
