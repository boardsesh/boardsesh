import { type ReactNode, type Ref, useEffect, useImperativeHandle } from 'react';
import { vi } from 'vitest';

import type { SheetTopBarTrailing } from '../../SheetTopBar';
import type { ButtonProps } from '../../Button.types';
import type { SegmentedControlProps } from '../../SegmentedControl.types';

const calls = vi.hoisted(() => ({
  snap: vi.fn(),
  copySticker: vi.fn(),
  request: vi.fn(),
  available: vi.fn(),
  share: vi.fn(),
  pick: vi.fn(),
  copy: vi.fn(),
  write: vi.fn(),
  release: vi.fn(),
  stage: vi.fn(),
  track: vi.fn(),
  finish: vi.fn(),
  current: true,
  authChanged: () => {},
}));

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  ActivityIndicator: () => <div>loading</div>,
  Image: ({ source }: { source: { uri: string } }) => <span>{source.uri}</span>,
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ height: 800 }),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key.split('.').at(-1) }) }));
vi.mock('expo-image-picker', () => ({ launchImageLibraryAsync: calls.pick }));
vi.mock('expo-clipboard', () => ({ setStringAsync: calls.copy, setImageAsync: calls.copySticker }));
vi.mock('../../Button', () => ({
  Button: ({ title, disabled, onPress, variant }: ButtonProps) => (
    <button data-variant={variant} disabled={disabled} onClick={onPress}>
      {title}
    </button>
  ),
}));
vi.mock('../../SegmentedControl', () => ({
  SegmentedControl: ({ options, onSelect }: SegmentedControlProps) =>
    options.map(({ key, label }) => (
      <button key={key} onClick={() => onSelect(key)}>
        {label}
      </button>
    )),
}));

vi.mock('../../Text', () => ({ Text: ({ children }: { children: ReactNode }) => <span>{children}</span> }));
vi.mock('../../SheetTopBar', () => ({
  SheetTopBar: ({
    leading,
    trailing,
  }: {
    leading: { kind: string; onPress: () => void };
    trailing?: SheetTopBarTrailing;
  }) => (
    <>
      <button onClick={leading.onPress}>{leading.kind}</button>
      {trailing && (
        <button disabled={trailing.disabled} onClick={trailing.onPress} aria-label={trailing.accessibilityLabel}>
          {trailing.label}
        </button>
      )}
    </>
  ),
}));
vi.mock('../../ModalSheet', () => ({
  ModalSheet: ({
    ref,
    visible,
    header,
    children,
    onFullyDismissed,
  }: {
    ref: Ref<{ snapToIndex: (index: number) => void }>;
    visible: boolean;
    header: ReactNode;
    children: ReactNode;
    onFullyDismissed: () => void;
  }) => {
    useImperativeHandle(ref, () => ({ snapToIndex: calls.snap }));
    useEffect(() => {
      if (!visible) {
        onFullyDismissed();
      }
    }, [visible, onFullyDismissed]);
    return visible ? (
      <div>
        {header}
        {children}
      </div>
    ) : null;
  },
}));
vi.mock('../use-highlight-menu-size', () => ({ useHighlightMenuSize: () => ({ snapPoints: ['50%', '90%'] }) }));
vi.mock('../../../theme/tokens', () => ({ cardCorners: {}, spacing: {}, borderRadius: {} }));
vi.mock('../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ gradeFormat: 'font' }) }));
vi.mock('../../../lib/graphql/client', () => ({ getHttpClient: () => ({ request: calls.request }) }));
vi.mock('../../../lib/analytics', () => ({ track: calls.track }));
vi.mock('../../../lib/instagram-share', () => ({
  isBetaReelAvailable: calls.available,
  isInstagramAvailable: calls.available,
  shareInstagramArtwork: calls.share,
  hasInstagramShareModule: () => true,
}));
vi.mock('../../../lib/auth-store', () => ({
  isAuthCredentialGenerationCurrent: () => calls.current,
  captureAuthCredentialGeneration: () => 1,
  subscribeAuthCredentialGenerationChanges: (listener: () => void) => {
    calls.authChanged = listener;
    return () => {};
  },
}));
vi.mock('../../../lib/temporary-share-image', () => ({
  stagePickedClip: calls.stage,
  validateShareImage: vi.fn(),
  withTemporaryShareImage: calls.write,
}));

vi.mock('react-native-svg', () => ({
  default: () => null,
  Defs: () => null,
  LinearGradient: () => null,
  Stop: () => null,
  Rect: () => null,
  Circle: () => null,
  Path: () => null,
}));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ brandColors: {}, systemColors: {} }) }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../HighlightClimbSummary', () => ({ HighlightClimbSummary: () => null, HighlightBoardThumbnail: () => null }));
vi.mock('../../ArtRow', () => ({
  ArtRow: ({ title, onPress }: { title: string; onPress: () => void }) => <button onClick={onPress}>{title}</button>,
}));
vi.mock('../../InsetGroupedList', () => ({
  InsetGroupedList: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({
    accessibilityLabel,
    accessibilityState,
    onPress,
    disabled,
  }: {
    accessibilityLabel: string;
    accessibilityState: { selected: boolean };
    onPress: () => void;
    disabled: boolean;
  }) => (
    <button aria-pressed={accessibilityState.selected} disabled={disabled} onClick={onPress}>
      {accessibilityLabel}
    </button>
  ),
}));
export { calls };
