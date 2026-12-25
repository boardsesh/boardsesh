import type { MoreSection } from '../../MoreForm.types';
import type { SettingsTranslate } from '../root/settings-pages';

/** What this phone knows about what we remember. Everything a climber can do is there once it knows. */
export type WatchingState =
  | { kind: 'loading' }
  /** There was never a signal to ask with. */
  | { kind: 'offline' }
  | { kind: 'failed'; onRetry: () => void }
  | {
      kind: 'known';
      isOn: boolean;
      /** Whether how they watch is kept too. Null for the moment before the server has said so again. */
      hasDetail: boolean | null;
      isOffline: boolean;
      /** What the switch was just put on, until that is saved or taken back. */
      picked: boolean | null;
      isClearing: boolean;
      onChange: (isOn: boolean) => void;
      onClear: () => void;
    };

const REMEMBER = 'watchHistory';

/** What is kept now, in the words of the privacy page. It never asks for more: that is what the question about analytics is for. */
function whatIsKept(t: SettingsTranslate, isOn: boolean, hasDetail: boolean | null): string[] {
  if (!isOn) {
    return [t('video:settings.watchedOff')];
  }
  if (hasDetail === null) {
    return [];
  }
  return [hasDetail ? t('video:settings.watchedKept') : t('video:settings.watchedKeptOnly')];
}

/** Settings › Videos, for whoever can watch them: the switch for their watch history, and clearing it. */
export function buildWatchingSection(t: SettingsTranslate, state: WatchingState): MoreSection {
  const label = t('video:settings.watched');
  const section = { key: 'watching', title: t('video:settings.watching') };
  const why = t('video:settings.watchedWhy');
  if (state.kind === 'loading') {
    return { ...section, footer: why, rows: [{ kind: 'value', key: 'watchHistoryLoading', label, busy: true }] };
  }
  if (state.kind === 'offline') {
    const subtitle = t('video:settings.watchedOffline');
    return { ...section, footer: why, rows: [{ kind: 'value', key: 'watchHistoryOffline', label, subtitle }] };
  }
  if (state.kind === 'failed') {
    const subtitle = t('video:settings.watchedFailed');
    return {
      ...section,
      footer: why,
      rows: [
        { kind: 'value', key: 'watchHistoryFailed', label, subtitle },
        { kind: 'button', key: 'watchHistoryRetry', label: t('common:actions.retry'), onPress: state.onRetry },
      ],
    };
  }
  const { isOn, hasDetail, isOffline, picked, isClearing } = state;
  const isBusy = picked !== null || isClearing;
  const rows: MoreSection['rows'] = [
    {
      kind: 'toggle',
      key: REMEMBER,
      label,
      value: picked ?? isOn,
      disabled: isOffline || isBusy,
      disabledReason: isOffline ? t('video:settings.watchedOffline') : undefined,
      onValueChange: state.onChange,
    },
  ];
  // Off has cleared it already.
  if (isOn) {
    rows.push({
      kind: 'button',
      key: 'clearWatched',
      label: t('video:settings.clearWatched'),
      role: 'destructive',
      emphasis: 'subtle',
      disabled: isOffline || isBusy,
      loading: isClearing,
      onPress: state.onClear,
    });
  }
  return { ...section, footer: [why, ...whatIsKept(t, isOn, hasDetail)].join(' '), rows };
}
