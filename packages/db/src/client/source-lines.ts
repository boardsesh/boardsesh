// Which files Sentry reads for the lines of code around a stack frame. A leaf of
// pure functions without imports, so `instrument.ts` can load it before the OTel
// patching (same rule as `config`).
//
// The SDK reads frames out of text (see `stack-lines`) and then the file each one
// names, before any hook. We only want lines of code, so it only gets to read code.

/** What we run: TypeScript through tsx, and JavaScript. */
const CODE_FILE = /\.[cm]?[jt]sx?$/;

type Frame = { filename?: unknown; lineno?: unknown };
type EventWithFrames = { exception?: { values?: Array<{ stacktrace?: { frames?: Frame[] } }> } };
type ProcessEvent = (event: EventWithFrames, ...rest: unknown[]) => unknown;

function framesOutsideCode({ exception }: EventWithFrames): Frame[] {
  return (exception?.values ?? [])
    .flatMap(({ stacktrace }) => stacktrace?.frames ?? [])
    .filter(
      ({ filename, lineno }) => lineno !== undefined && !(typeof filename === 'string' && CODE_FILE.test(filename)),
    );
}

/**
 * Sentry's `contextLinesIntegration`, for code files only. The SDK passes over a
 * frame without a line number, so the others are without one while it reads. What
 * is sent is the same: issues are grouped on their frames and these lines.
 */
export function readOnlyCode<TIntegration extends { name: string }>(contextLines: TIntegration): TIntegration {
  const { processEvent } = contextLines as { processEvent?: ProcessEvent };
  if (!processEvent) {
    return contextLines;
  }
  const processCodeFrames: ProcessEvent = async (event, ...rest) => {
    const passedOver = framesOutsideCode(event).map((frame) => ({ frame, lineno: frame.lineno }));
    for (const { frame } of passedOver) {
      delete frame.lineno;
    }
    try {
      return await processEvent.call(contextLines, event, ...rest);
    } finally {
      for (const { frame, lineno } of passedOver) {
        frame.lineno = lineno;
      }
    }
  };
  return { ...contextLines, processEvent: processCodeFrames };
}
