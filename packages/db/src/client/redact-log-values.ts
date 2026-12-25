// The values of a failed query out of what a process prints (#9165). A leaf of
// pure functions, like `redact-query-values`, which has the rules: this file only
// knows what a log line can be made of.
//
// A line is printed twice over, as JSON and through `util.inspect`, from objects
// that belong to the caller. So the walk edits a copy that both print the way they
// print the original. Only what leads to a value is copied: a line without one, and
// the objects beside it on a line with one, are handed back as they came.

import { inspect } from 'node:util';
import { behindMessage } from './redact-exceptions';
import {
  hasValueFields,
  isDriverError,
  linkedErrorsOf,
  MAX_LINKED_ERRORS,
  redactQueryValues,
  redactTree,
  rewriteFor,
  type Rewrite,
  type Walk,
} from './redact-query-values';

type LoggedObject = Record<string | symbol, unknown>;

/** What V8 and `util.inspect` read from an error although `Object.keys` does not name it. */
const HIDDEN_ERROR_FIELDS = ['name', 'message', 'stack', 'cause', 'errors'];

/** What an object prints through `util.inspect` when it says so itself. */
const CUSTOM_INSPECT = Symbol.for('nodejs.util.inspect.custom');

/** How `util.inspect` prints a promise, and one of a class of its own. */
const PRINTED_PROMISE = /Promise\]? \{/;
/** As deep as the logger prints an argument. */
const PRINTED_DEPTH = 4;

/** The most objects one line is read for. */
const MAX_PRINTED_OBJECTS = 100_000;
/** Sentry follows as many. */
const MAX_PRINTED_CAUSES = 5;

function isErrorLike(node: LoggedObject): boolean {
  return node instanceof Error || (typeof node.stack === 'string' && typeof node.message === 'string');
}

/** `Buffer` and the like, and dates. They hold no text. */
function isPlainData(node: object): boolean {
  return ArrayBuffer.isView(node) || node instanceof Date;
}

function printsItself(node: LoggedObject): boolean {
  return typeof node[CUSTOM_INSPECT] === 'function';
}

type ReadPart = (part: unknown, field: string, node: LoggedObject) => void;

/** Calls `read` with everything a printed line can show of one object, but not what its `toJSON` returns. */
function readParts(node: LoggedObject, read: ReadPart): void {
  if (node instanceof Map || node instanceof Set) {
    node.forEach((value: unknown, key: unknown) => {
      read(key, '', node);
      read(value, '', node);
    });
  }
  // Neither format shows an inherited field or a hidden symbol, but an object that
  // prints itself can.
  for (const field in node) {
    if (Object.hasOwn(node, field) || printsItself(node)) {
      read(node[field], field, node);
    }
  }
  for (const symbol of Object.getOwnPropertySymbols(node)) {
    if (Object.prototype.propertyIsEnumerable.call(node, symbol) || printsItself(node)) {
      read(node[symbol], '', node);
    }
  }
  if (isErrorLike(node)) {
    for (const field of HIDDEN_ERROR_FIELDS) {
      read(node[field], field, node);
    }
    read(node.originalError, 'originalError', node);
  }
}

/**
 * Visits every object a printed line can show, nearest first: `enter` gets the
 * object and `read` what is in it. Runs on every line, so it makes nothing it does
 * not need.
 */
function visitPrinted(root: object, enter: (node: LoggedObject) => void, read: ReadPart): void {
  const objects = new Set<object>([root]);
  // What a `toJSON` returned. JSON does not call another one on it.
  let returned: Set<object> | undefined;
  const readAndAdd: ReadPart = (part, field, node) => {
    read(part, field, node);
    if (typeof part === 'object' && part !== null) {
      if (returned?.delete(part)) {
        // Back in line, to be visited with its own `toJSON` as well.
        objects.delete(part);
      }
      objects.add(part);
    }
  };
  let visited = 0;
  // The loop also visits what is added on the way.
  for (const node of objects) {
    visited += 1;
    if (visited > MAX_PRINTED_OBJECTS) {
      throw new RangeError('Too many objects for one log line');
    }
    if (isPlainData(node)) {
      continue;
    }
    const logged = node as LoggedObject;
    enter(logged);
    readParts(logged, readAndAdd);
    if (typeof logged.toJSON === 'function' && !returned?.has(node)) {
      const printed: unknown = logged.toJSON();
      read(printed, '', logged);
      if (typeof printed === 'object' && printed !== null && !objects.has(printed)) {
        returned ??= new Set();
        returned.add(printed);
        objects.add(printed);
      }
    }
  }
}

/**
 * An object with a promise somewhere in it that prints itself without one, as a
 * `fetch` response does.
 */
function leavesPromiseOut(node: object): boolean {
  return (
    !(node instanceof Promise) &&
    printsItself(node as LoggedObject) &&
    !PRINTED_PROMISE.test(inspect(node, { depth: PRINTED_DEPTH }))
  );
}

type Reading = {
  holdsValues: boolean;
  /** What a promise settled with is printed, but can't be read here. */
  holdsPromise: boolean;
  /** Nearest first. */
  errors: LoggedObject[];
};

/** Whether anything in what is logged can hold a value, and the errors behind it. */
function readLogged(root: object): Reading {
  const errors: LoggedObject[] = [];
  let holdsValues = false;
  let holdsPromise = false;
  visitPrinted(
    root,
    (node) => {
      holdsValues ||= hasValueFields(node);
      holdsPromise ||= node instanceof Promise;
      if (errors.length < MAX_LINKED_ERRORS && (isErrorLike(node) || isDriverError(node))) {
        errors.push(node);
      }
    },
    (part) => {
      if (typeof part === 'string') {
        holdsValues ||= redactQueryValues(part) !== part;
      }
    },
  );
  return { holdsValues, holdsPromise, errors };
}

/** Of everything printed, whether a value or a promise is in it or in something behind it. */
function findHolders(root: object, rewrite: Walk['rewrite']): Map<object, boolean> {
  const holders = new Map<object, boolean>();
  const printedIn = new Map<object, object[]>();
  const found = new Set<object>();
  const promises = new Set<object>();
  visitPrinted(
    root,
    (node) => {
      holders.set(node, false);
      if (hasValueFields(node)) {
        found.add(node);
      }
      if (node instanceof Promise) {
        promises.add(node);
      }
    },
    (part, field, node) => {
      if (typeof part === 'string') {
        if (rewrite(part, field, node) !== part) {
          found.add(node);
        }
      } else if (typeof part === 'object' && part !== null) {
        const around = printedIn.get(part);
        if (around) {
          around.push(node);
        } else {
          printedIn.set(part, [node]);
        }
      }
    },
  );
  // The loops also visit what is added on the way.
  for (const holder of found) {
    holders.set(holder, true);
    printedIn.get(holder)?.forEach((node) => found.add(node));
  }
  for (const holder of promises) {
    if (!holders.get(holder) && !leavesPromiseOut(holder)) {
      holders.set(holder, true);
      printedIn.get(holder)?.forEach((node) => promises.add(node));
    }
  }
  return holders;
}

/**
 * A stack without the values in its message, and with the frames printed behind
 * it. When the end of the message can't be found the frames go too: a value can
 * have lines that look like one.
 */
function redactStack(stack: string, messages: string[], rewrite: Rewrite): string {
  const frames = behindMessage(stack, messages);
  if (frames === stack) {
    return rewrite(stack);
  }
  const head = rewrite(stack.slice(0, stack.length - frames.length));
  return rewrite(frames) === frames ? head + frames : head;
}

/** Rewrites one string of a line about these errors. */
function lineRewriteFor(errors: LoggedObject[]): Walk['rewrite'] {
  const rewrite = rewriteFor(errors);
  const messages = [...new Set(errors.map(({ message }) => message).filter((message) => typeof message === 'string'))];
  return (text, field, owner) => {
    const logged = owner as LoggedObject;
    const { message, stack } = logged;
    if (field !== 'stack' || typeof stack !== 'string') {
      return rewrite(text);
    }
    // `errors` stops at a number, and a driver error past it has a message of its own.
    const rewriteOwn = isDriverError(logged) ? rewriteFor([logged]) : undefined;
    return redactStack(
      stack,
      typeof message === 'string' ? [message, ...messages] : messages,
      rewriteOwn ? (part) => rewrite(rewriteOwn(part)) : rewrite,
    );
  };
}

/** Without its own `toJSON`, which can read what a copy does not have. */
function copyFields(node: object): Record<string, unknown> {
  return Object.fromEntries(Object.entries(node).filter(([field]) => field !== 'toJSON'));
}

/** What an object chose to print, and not the fields it may have left out for a reason. */
function copyPrinted(printed: unknown): object {
  if (typeof printed !== 'object' || printed === null) {
    return {};
  }
  return Array.isArray(printed) ? [...printed] : copyFields(printed);
}

type CopiedInstance = { copy: object; prototype: object | null; hidden: string[] };

/** Copies one object at a time. The copies are plain while they are walked and get their kind back from `finish`. */
class LogCopies {
  readonly #root: object;
  readonly #holders: Map<object, boolean>;
  readonly #instances: CopiedInstance[] = [];

  constructor(root: object, holders: Map<object, boolean>) {
    this.#root = root;
    this.#holders = holders;
  }

  copyOf(node: object): object | undefined {
    if (isPlainData(node)) {
      return undefined;
    }
    // An object that was not there before comes from a getter, and can be anything.
    if (node !== this.#root && this.#holders.get(node) === false) {
      return undefined;
    }
    if (Array.isArray(node)) {
      return [...node];
    }
    const logged = node as LoggedObject;
    const isError = isErrorLike(logged);
    if (!isError && node !== this.#root) {
      if (typeof logged.toJSON === 'function') {
        return copyPrinted(logged.toJSON());
      }
      if (node instanceof Map || node instanceof Set || printsItself(logged)) {
        return {};
      }
    }
    const copy = node instanceof Promise ? {} : copyFields(node);
    const hidden = isError
      ? HIDDEN_ERROR_FIELDS.filter((field) => !Object.hasOwn(copy, field) && logged[field] !== undefined)
      : [];
    for (const field of hidden) {
      copy[field] = logged[field];
    }
    if (isError || typeof logged.toJSON !== 'function') {
      this.#instances.push({
        copy,
        prototype: Object.getPrototypeOf(node),
        // The copy of another realm's error prints as an object, so its fields have to show.
        hidden: node instanceof Error ? hidden : [],
      });
    }
    return copy;
  }

  finish(): void {
    for (const { copy, prototype, hidden } of this.#instances) {
      for (const field of hidden) {
        Object.defineProperty(copy, field, { enumerable: false });
      }
      Object.setPrototypeOf(copy, prototype);
    }
  }
}

/**
 * What is about to be logged without the values of a failed query: `logged` itself
 * when it holds none, a copy otherwise. Errors in the copy are still errors, with
 * their SQL, SQLSTATE, names and stack frames. Nothing the caller passed is edited.
 *
 * Throws when the caller's objects can't be read, or not all of them. So the caller
 * decides what is left to print.
 */
export function withoutQueryValues<TLogged extends object>(logged: TLogged): TLogged {
  const { holdsValues, holdsPromise, errors } = readLogged(logged);
  if (!holdsValues && !holdsPromise) {
    return logged;
  }
  const rewrite = lineRewriteFor(errors);
  const holders = findHolders(logged, rewrite);
  if (!holdsValues && !holders.get(logged)) {
    return logged;
  }
  const copies = new LogCopies(logged, holders);
  const redacted = redactTree(logged, { editable: (node) => copies.copyOf(node), rewrite, seen: new Map() });
  copies.finish();
  return redacted as TLogged;
}

export type ErrorWords = { name?: string; message?: string; stack?: string; code?: string; cause?: ErrorWords };

/**
 * What an error and its causes say, without the values of a failed query. For a line
 * that `withoutQueryValues` could not read: this reads nothing else of the error.
 * Undefined when that can't be read either.
 */
export function wordsOf(error: Error): ErrorWords | undefined {
  try {
    const rewrite = lineRewriteFor(linkedErrorsOf({ originalException: error }));
    const read = (node: LoggedObject, causesLeft: number): ErrorWords => {
      const words: ErrorWords = {};
      for (const field of ['name', 'message', 'stack'] as const) {
        const text = node[field];
        if (typeof text === 'string') {
          words[field] = rewrite(text, field, node);
        }
      }
      if (isDriverError(node)) {
        words.code = String(node.code);
      }
      const { cause } = node;
      if (causesLeft > 0 && typeof cause === 'object' && cause !== null && isErrorLike(cause as LoggedObject)) {
        words.cause = read(cause as LoggedObject, causesLeft - 1);
      }
      return words;
    };
    return read(error as unknown as LoggedObject, MAX_PRINTED_CAUSES);
  } catch {
    return undefined;
  }
}
