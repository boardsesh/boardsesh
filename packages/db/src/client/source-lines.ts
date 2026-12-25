// Which files Sentry reads for the lines of code around a stack frame. A leaf of
// pure functions without imports, so `instrument.ts` can load it before the OTel
// patching (same rule as `config`).
//
// The SDK reads frames out of text (see `stack-lines`) and then the file each one
// names, before any hook. We only want lines of code, so it only gets to read code,
// and for one event at a time.

/** What we run: TypeScript through tsx, and JavaScript. */
const CODE_FILE = /\.[cm]?[jt]sx?$/;

/** Shorter than an event gets to leave when the process has to exit. */
const LONGEST_WAIT_MS = 1000;

type Frame = { filename?: unknown };
type EventWithFrames = { exception?: { values?: Array<{ stacktrace?: { frames?: Frame[] } }> } };
type ProcessEvent = (event: EventWithFrames, ...rest: unknown[]) => unknown;

/** A name with a NUL in it is no file's. */
function isInCodeFile({ filename }: Frame): boolean {
  return typeof filename === 'string' && CODE_FILE.test(filename) && !filename.includes('\0');
}

/**
 * What the SDK gets of an event. The frames in it are the event's own, and the SDK
 * puts the lines on the frames, so the event has them as well.
 */
function withCodeFramesOnly(event: EventWithFrames): EventWithFrames {
  const values = event.exception?.values?.map((value) => ({
    ...value,
    stacktrace: { ...value.stacktrace, frames: value.stacktrace?.frames?.filter(isInCodeFile) },
  }));
  return { ...event, exception: { ...event.exception, values } };
}

/**
 * Sentry's `contextLinesIntegration`, for code files only and one event at a time.
 * What is sent is the same: issues are grouped on their frames and these lines. An
 * event that waits still counts as open for `Sentry.flush`. After the longest wait, or
 * when reading fails, it goes without its lines. The event whose files are being read
 * keeps the turn until that is done.
 */
export function readOnlyCode<TIntegration extends { name: string }>(contextLines: TIntegration): TIntegration {
  const { processEvent } = contextLines as { processEvent?: ProcessEvent };
  if (!processEvent) {
    return contextLines;
  }
  // Empty and false when there is nothing to read, so nothing of an event stays behind.
  const waiting = new Set<() => void>();
  let reading = false;
  // The event with the turn has had its longest wait. Until it is done, the others go straight on.
  let overdue = false;

  const readLines: (...args: Parameters<ProcessEvent>) => Promise<void> = async (event, ...rest) => {
    reading = true;
    try {
      await processEvent.call(contextLines, withCodeFramesOnly(event), ...rest);
    } finally {
      reading = false;
      overdue = false;
      const [startNext] = waiting;
      startNext?.();
    }
  };

  const processCodeFrames: ProcessEvent = async (event, ...rest) => {
    // The SDK has nothing to read for an event without one either, like a transaction.
    if (!event.exception || overdue) {
      return event;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await new Promise<void>((resolve) => {
        const start = () => {
          waiting.delete(start);
          readLines(event, ...rest).then(resolve, () => resolve());
        };
        timer = setTimeout(() => {
          waiting.delete(start);
          // The one with the turn came first, so its wait is over as well.
          overdue = true;
          resolve();
        }, LONGEST_WAIT_MS);
        if (reading) {
          waiting.add(start);
        } else {
          start();
        }
      });
    } finally {
      clearTimeout(timer);
    }
    return event;
  };
  return { ...contextLines, processEvent: processCodeFrames };
}
