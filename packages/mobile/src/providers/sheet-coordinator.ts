// The types of the sheet scheduler. What it does is in sheet-presentation-provider.tsx.

export type PresenterGroup = 'root' | (string & {});

/** Result of an awaitable surface dismissal. `aborted` means the registered
 * host disappeared before its native dismiss settled; callers must stop the
 * handoff instead of presenting a replacement over an indeterminate teardown. */
export type DismissAndWaitResult = { status: 'dismissed' } | { status: 'aborted' };
/** Waiting never opens or closes a surface. A changed or cancelled presentation
 * request aborts its callers instead of letting them act on a stale parent. */
export type WaitForPresentationResult = { status: 'presented' } | { status: 'aborted' };

export type Registration = {
  group: PresenterGroup;
  /** A native child presents from this settled sheet, in its own group. */
  parentId?: string;
  present: () => void;
  dismiss: () => void;
  onFullyDismissed?: () => void;
  /** The coordinator displaced this sheet to present another one in the same
   * group. A displaced sheet is CLOSED, not suspended: the parent must clear
   * whatever state drove `open`, exactly as it does for a user pan-down.
   * Without this, the parent's stale open-state left the sheet flagged as
   * desired-open, and it re-presented "at random" when the displacing sheet
   * closed (the phantom tick-sheet bug). */
  onDisplaced?: () => void;
};

export type SheetCoordinator = {
  register: (reg: { id: string } & Registration) => () => void;
  /** Declarative entry point: the desired open/closed state for a sheet. The
   * scheduler reconciles it against what's physically presented. */
  setDesiredOpen: (id: string, open: boolean) => void;
  /** Close this sheet and resolve only after the coordinator's existing native
   * settle signal / platform ceiling. Duplicate callers share the same settle;
   * unregistering the host resolves every pending caller as `aborted`. */
  dismissAndWait: (id: string) => Promise<DismissAndWaitResult>;
  /** For a screen that comes from outside, as from a push: one pushed while a
   * native sheet is up lands under it. Closes every sheet like a sheet that
   * displaces it would, so its parent hears of it, and resolves once all are gone. */
  dismissAllAndWait: () => Promise<void>;
  /** Await this sheet's already-requested presentation without dismissing its
   * parent or changing sibling replacement. Closing, displacement, unregister
   * or a newer request aborts callers before that presentation settles. */
  waitForPresentation: (id: string) => Promise<WaitForPresentationResult>;
  /** The native sheet finished its dismiss animation (patched `@expo/ui`
   * `onDismiss`). Early-resolves the settle so the next transition can start. */
  notifyFullyDismissed: (id: string) => void;
  /** The native sheet started closing on its own (user pan-down / backdrop tap),
   * i.e. NOT driven by the coordinator. Opens a settle window so nothing presents
   * over the still-animating dismiss. */
  notifyClosed: (id: string) => void;
  /** For an `onFullyDismissed` that changes a native bar or pushes a screen, which
   * can hang iOS during a dismiss (#6619). That one runs at the ceiling, when a slow
   * dismiss may still be on its way. This runs `run` at once when the dismiss was on
   * time, else when it is really over (or `LATE_DISMISS_HOLD_MS` later). */
  whenGone: (run: () => void, group?: PresenterGroup) => void;
  isPresented: (id: string) => boolean;
  /** A physically involved host has a pending close, so focus cannot reopen it. */
  isClosing: (id: string) => boolean;
  isBusy: (group?: PresenterGroup) => boolean;
};
