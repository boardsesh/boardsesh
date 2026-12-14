import { addErrorBreadcrumb } from '../lib/error-reporting';
import type { ProfileDiagnosticField } from './AuthTextInput.types';

function describeTextChange(previous: string, next: string) {
  if (next === '') {
    return 'cleared';
  }
  if (next.length < previous.length) {
    return 'shortened';
  }
  return next.length === previous.length ? 'same-length' : 'lengthened';
}

// The bridge observes these callbacks asynchronously. A fatal native update can
// happen before its callbacks arrive, so the trail describes the last JS observations.
export function createProfileTextSelectionDiagnostics(field: ProfileDiagnosticField) {
  let focus: 'unknown' | 'focused' | 'blurred' = 'unknown';
  let selection: 'unknown' | 'caret' | 'range' = 'unknown';
  let sawRange = false;
  let reportedNativeEdit = false;
  const externalTransitions = new Set<string>();

  function record(
    message: 'focus changed' | 'range observed' | 'native edit after range' | 'external write',
    transition?: ReturnType<typeof describeTextChange>,
  ) {
    try {
      addErrorBreadcrumb({
        category: 'edit-profile-text-selection',
        message,
        data: { field, focus, selection, ...(transition ? { transition } : {}) },
      });
    } catch {
      // The Sentry bridge is best effort. Always let the input update proceed.
    }
  }

  function recordRange() {
    if (focus !== 'focused' || selection !== 'range' || sawRange) {
      return;
    }
    sawRange = true;
    record('range observed');
  }

  return {
    focusChanged: (focused: boolean) => {
      const nextFocus = focused ? 'focused' : 'blurred';
      if (focus === nextFocus) {
        return;
      }
      focus = nextFocus;
      if (!focused) {
        selection = 'unknown';
        sawRange = false;
        reportedNativeEdit = false;
      }
      record('focus changed');
      // Expo can report a range before focus and only emits it once.
      recordRange();
    },
    selectionChanged: ({ start, end }: { start: number; end: number }) => {
      selection = start === end ? 'caret' : 'range';
      recordRange();
    },
    nativeTextChanged(previous: string, next: string) {
      // One edit after a range per focus keeps native typing off the breadcrumb trail.
      if (!sawRange || reportedNativeEdit || next === previous) {
        return;
      }
      reportedNativeEdit = true;
      record('native edit after range', describeTextChange(previous, next));
    },
    externalWrite(previous: string, next: string) {
      const transition = describeTextChange(previous, next);
      const signature = `${focus}:${selection}:${transition}`;
      if (externalTransitions.has(signature)) {
        return;
      }
      externalTransitions.add(signature);
      record('external write', transition);
    },
  };
}
