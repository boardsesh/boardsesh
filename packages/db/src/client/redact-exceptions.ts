// The exceptions of a Sentry event: their messages without query values, and
// their stacks without the frames Sentry read out of one. A leaf of pure
// functions, only for `redact-query-values`, which knows what a value looks like,
// and for `redact-log-values`, which has to find the frames in a printed stack too.
//
// Sentry reads `error.stack` as text and takes any line with `at ` in it for a
// frame. V8 prints the message into that text first, so a value such as
// `see you at me@example.com` arrives as a frame with the address as its file
// name. Judging a frame by its looks goes wrong both ways (`Promise.all (index 1)`
// is real), so the place decides: a frame stays when it is printed behind the
// message, or in what is left of the message once its values are out.

import { frameLines } from './stack-lines';

type StackFrame = { filename?: unknown; function?: unknown; lineno?: unknown; colno?: unknown };
type EventException = { value?: unknown; stacktrace?: { frames?: unknown } };
type PrintedFrame = { name: string; location: string };

/** The line Sentry's own parser looks for. */
const FRAME_LINE = /at (?:async )?(?:(.+?)\s+\()?(?:(.+:\d+:\d*)|([^)]+))\)?/;

/** What V8 prints behind a message: frames, or nothing at all. */
const FRAMES_ONLY = /^(?:\n +at |$)/;

/** The failures of one batch start the same, so a message is compared from its end. */
const COMPARED_FIRST = 64;

/** What Sentry's Next.js SDK writes for the build directory. */
const NEXT_BUILD_DIRECTORY = 'app:///_next';

function decodeLocation(location: string): string {
  try {
    return decodeURI(location);
  } catch {
    return location;
  }
}

function readPrintedFrames(text: string): PrintedFrame[] {
  return frameLines(text).flatMap((line) => {
    const match = FRAME_LINE.exec(line);
    return match ? [{ name: match[1] ?? '', location: decodeLocation(match[2] ?? match[3]) }] : [];
  });
}

function isPrintedAs(frame: StackFrame, printed: PrintedFrame): boolean {
  const { filename, function: functionName, lineno, colno } = frame;
  // `X.<anonymous>` arrives as `X.?`, and a function without a name as `?`.
  if (typeof functionName === 'string' && !printed.name.includes(functionName.replace(/\.?\?$/, ''))) {
    return false;
  }
  if (lineno === undefined) {
    return filename === printed.location;
  }
  // The end is enough: a printed path can start with `file://` or the build directory.
  const position = [filename, lineno, colno].join(':');
  return printed.location.endsWith(position.replace(NEXT_BUILD_DIRECTORY, ''));
}

/**
 * The stack from the end of its message on. A GraphQLError prints the message of
 * the error it wraps. When a message was shortened after the stack was printed,
 * the rest of it comes next instead of a frame, and the stack is returned whole.
 */
export function behindMessage(stack: string, messages: string[]): string {
  const [firstLine] = stack.split('\n', 1);
  let end = 0;
  for (const start of [0, firstLine.indexOf(': ') + 2]) {
    for (const message of messages) {
      const messageEnd = start + message.length;
      if (
        message !== '' &&
        messageEnd > end &&
        stack.endsWith(message.slice(-COMPARED_FIRST), messageEnd) &&
        stack.startsWith(message, start)
      ) {
        end = messageEnd;
      }
    }
  }
  const behind = stack.slice(end);
  return FRAMES_ONLY.test(behind) ? behind : stack;
}

function textOf(errors: Array<Record<string, unknown>>, field: 'message' | 'stack'): string[] {
  return errors.map((error) => error[field]).filter((text) => typeof text === 'string');
}

/**
 * Edits `exceptions` in place. `errors` are the live ones they were made from:
 * only those still have the stack as V8 printed it. When a value is found and the
 * stack is not there to compare with, the frames go, as text does when unsure.
 */
export function redactExceptions(
  exceptions: EventException[],
  errors: Array<Record<string, unknown>>,
  rewrite: (text: string) => string,
): void {
  const keptMessages = new Map<string, string>();
  const redactMessage = (message: string) => {
    const kept = keptMessages.get(message) ?? rewrite(message);
    keptMessages.set(message, kept);
    return kept;
  };
  const messages = textOf(errors, 'message');
  messages.forEach(redactMessage);
  for (const exception of exceptions) {
    if (typeof exception.value === 'string') {
      exception.value = redactMessage(exception.value);
    }
  }

  const stacks = textOf(errors, 'stack').map((stack) => behindMessage(stack, messages));
  // A value in what is left means the stack was printed with another message.
  const cleanStacks = stacks.filter((stack) => rewrite(stack) === stack);
  const foundValue = [...keptMessages].some(([message, kept]) => message !== kept);
  if (!foundValue && cleanStacks.length === stacks.length) {
    return;
  }
  const printedFrames = [...keptMessages.values(), ...cleanStacks].flatMap(readPrintedFrames);
  for (const { stacktrace } of exceptions) {
    if (stacktrace && Array.isArray(stacktrace.frames)) {
      stacktrace.frames = (stacktrace.frames as StackFrame[]).filter((frame) =>
        printedFrames.some((printed) => isPrintedAs(frame, printed)),
      );
    }
  }
}
