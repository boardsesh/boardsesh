import type { TFunction } from 'i18next';
import type { SheetTopBarLeading, SheetTopBarTrailing } from '../SheetTopBar';
import type { MoonBoardImportStep } from '../../lib/moonboard-import/moonboard-import-flow';
import type { MoonBoardImportSource, MoonBoardImportViewProps } from './MoonBoardImportView';

// The MoonBoard import's top bar, step by step: the way out leading, the one
// primary action trailing. Nothing that dismisses or commits sits in the body.
// See docs/mobile/mobile-sheets-vs-routes.md, "Where actions go".

/**
 * The way out of each step. The invite's is a decline ("Not now"); from
 * Settings it is a plain close. The two steps that end in Done have no leading
 * action: Done is the way out there.
 */
export function moonBoardImportLeading(
  t: TFunction<'settings'>,
  source: MoonBoardImportSource,
  step: MoonBoardImportStep,
  onClose: () => void,
): SheetTopBarLeading | undefined {
  if (step === 'in-progress' || step === 'done') {
    return undefined;
  }
  if (source === 'invite' && step === 'connect') {
    return { kind: 'cancel', label: t('aurora.moonboard.logbookImport.notNow'), onPress: onClose };
  }
  return { kind: 'close', onPress: onClose, accessibilityLabel: t('aurora.moonboard.logbookImport.close') };
}

type TrailingHandlers = Pick<
  MoonBoardImportViewProps,
  'busy' | 'canConnect' | 'onConnect' | 'onRequest' | 'onRetryLoad' | 'onClose'
>;

/**
 * Each step's one primary action, in the top bar's trailing slot. Prominent when
 * it commits, and for Done, the copy steps' only way out.
 */
export function moonBoardImportTrailing(
  t: TFunction<'settings'>,
  step: MoonBoardImportStep,
  { busy, canConnect, onConnect, onRequest, onRetryLoad, onClose }: TrailingHandlers,
): SheetTopBarTrailing | undefined {
  switch (step) {
    case 'connect':
      return {
        testID: 'moonboard-import-connect',
        kind: 'send',
        prominent: true,
        label: t('aurora.moonboard.logbookImport.connect'),
        disabled: !canConnect,
        loading: busy === 'link',
        onPress: onConnect,
      };
    case 'relink':
      return {
        testID: 'moonboard-import-relink',
        kind: 'send',
        prominent: true,
        label: t('aurora.moonboard.logbookImport.relink.submit'),
        disabled: !canConnect,
        loading: busy === 'link' || busy === 'request',
        onPress: onConnect,
      };
    case 'ready':
      return {
        testID: 'moonboard-import-request',
        kind: 'send',
        prominent: true,
        label: t('aurora.moonboard.logbookImport.ready.request'),
        disabled: busy !== null,
        loading: busy === 'request',
        onPress: onRequest,
      };
    case 'in-progress':
    case 'done':
      return {
        testID: 'moonboard-import-close',
        kind: 'forward',
        prominent: true,
        label: t('aurora.moonboard.logbookImport.done.close'),
        onPress: onClose,
      };
    case 'load-failed':
      return {
        testID: 'moonboard-import-retry',
        kind: 'forward',
        label: t('aurora.moonboard.logbookImport.retry'),
        onPress: onRetryLoad,
      };
    case 'loading':
    case 'closed':
      return undefined;
  }
}
