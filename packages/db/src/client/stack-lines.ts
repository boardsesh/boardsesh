// The lines of a stack that Sentry can read a frame out of. A leaf of pure
// functions without imports, so `instrument.ts` can load it before the OTel
// patching (same rule as `config`).
//
// Sentry reads `error.stack` as text, on the thread that serves requests and
// before any hook. V8 prints the message into that text first, and a message can
// hold whatever a climber sent. Some lines take Sentry's pattern far longer than a
// real frame does, and it reads on until it has its 50 frames. So it only gets the
// lines that will be one, cut to a length and shape it reads in one go.

/** Sentry stops at 50 frames, and every line kept here gives one. The rest is slack. */
const MAX_FRAME_LINES = 100;
/** Sentry reads no further into a line either. */
const MAX_LINE_LENGTH = 1024;

const FRAME_START = 'at ';
/** A line V8 prints has one, or a few when there is an `eval` in an `eval`. */
const MAX_FRAME_STARTS = 10;

/** V8 prints none, and Sentry's pattern tries every part of one. */
const WIDE_GAP = /\s{100}/;

/** Sentry takes a line of dashes for a frame as well. */
const DASHES = /^\s*-{4,}$/;

/** The part of a line that Sentry reads as a frame, or undefined when there is none. */
function frameLine(line: string): string | undefined {
  // Sentry skips the line with an error's name and message.
  if (line.includes('Error: ')) {
    return undefined;
  }
  if (DASHES.test(line)) {
    return line;
  }
  // Behind `at )` or an `at ` at the end there is no frame, and Sentry tries the next.
  const start = line.search(/at [^)]/);
  if (start === -1 || WIDE_GAP.test(line.slice(start))) {
    return undefined;
  }
  let end = start;
  for (let starts = 0; starts < MAX_FRAME_STARTS && end !== -1; starts++) {
    end = line.indexOf(FRAME_START, end + FRAME_START.length);
  }
  return line.slice(start, end === -1 ? undefined : end);
}

/** Every line of `text` that Sentry reads a frame from, as far as it reads. */
export function frameLines(text: string, skipFirstLines = 0): string[] {
  const lines: string[] = [];
  let lineStart = 0;
  for (let index = 0; lineStart <= text.length && lines.length < MAX_FRAME_LINES; index++) {
    const newline = text.indexOf('\n', lineStart);
    const lineEnd = newline === -1 ? text.length : newline;
    const line =
      index < skipFirstLines
        ? undefined
        : frameLine(text.slice(lineStart, Math.min(lineEnd, lineStart + MAX_LINE_LENGTH)));
    if (line !== undefined) {
      lines.push(line);
    }
    lineStart = lineEnd + 1;
  }
  return lines;
}

type StackParser<TFrame> = (stack: string, skipFirstLines?: number, framesToPop?: number) => TFrame[];

/**
 * For Sentry's `stackParser` option: its own parser, given only the lines that can
 * be a frame. It decodes a file name twice and throws when the second time fails.
 * That would come out of `captureException` and lose the event, so it then reads
 * the stack without the lines that hold a `%`.
 */
export function boundedStackParser<TFrame>(parseStack: StackParser<TFrame>): StackParser<TFrame> {
  return (stack, skipFirstLines, framesToPop) => {
    const lines = frameLines(stack, skipFirstLines);
    try {
      return parseStack(lines.join('\n'), 0, framesToPop);
    } catch {
      return parseStack(lines.filter((line) => !line.includes('%')).join('\n'), 0, framesToPop);
    }
  };
}
