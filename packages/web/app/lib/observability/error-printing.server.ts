// Server code, but without `import 'server-only'`: `instrumentation.ts` installs
// this at boot, outside the React server layer that package needs.
import type { inspect, InspectOptions } from 'node:util';

/** Where Node looks for an object's own printer. Next puts one on every error. */
const PRINTER = Symbol.for('nodejs.util.inspect.custom');

/** `Symbol.for`, so a second copy of this module sees that the first one wrapped it. */
const WRAPPED = Symbol.for('boardsesh.errorPrinting');

type PrintError = (this: Error, depth: number | null, options: InspectOptions, print: typeof inspect) => unknown;
type ErrorPrototype = { [PRINTER]?: PrintError & { [WRAPPED]?: true } };

/**
 * The frames of a stack: what V8 writes behind the name and the message. Undefined
 * when the stack doesn't start with this message, because one of them was changed later.
 */
function framesOf({ message, stack }: Error): string | undefined {
  const messageStart = stack === undefined ? -1 : stack.indexOf(': ');
  if (stack === undefined || messageStart === -1 || !stack.startsWith(message, messageStart + 2)) {
    return undefined;
  }
  const frames = stack.slice(messageStart + 2 + message.length);
  return frames === '' || frames.startsWith('\n    at ') ? frames : undefined;
}

/** The error itself in everything but its `stack`. */
function withStack(error: Error, stack: string): Error {
  return new Proxy(error, { get: (target, key) => (key === 'stack' ? stack : Reflect.get(target, key)) });
}

/**
 * Next prints an error with a list of its frames, under the names of our own files
 * instead of the built ones. A line in a message can look like a frame, so here Next
 * only lists the real ones. The message it prints comes from the error itself.
 *
 * When the frames can't be told from the message, Node prints the stack as it was
 * written: with the message of that moment, and the names of the built files.
 */
export function installErrorPrinting(): void {
  const prototype = Error.prototype as ErrorPrototype;
  const printInNext = prototype[PRINTER];
  if (printInNext === undefined || printInNext[WRAPPED]) {
    return;
  }
  const printError: PrintError = function (depth, options, print) {
    try {
      const frames = framesOf(this);
      if (frames !== undefined) {
        return printInNext.call(withStack(this, frames), depth, options, print);
      }
    } catch {
      // Printing an error never replaces it with another one.
    }
    return print(this, { ...options, depth, customInspect: false });
  };
  prototype[PRINTER] = Object.assign(printError, { [WRAPPED]: true as const });
}
