import { type ReactNode, type Ref, useEffect, useImperativeHandle } from 'react';
import { afterEach, beforeEach, vi } from 'vitest';
import { cleanup } from '@testing-library/react';

import type { SheetTopBarTrailing } from '../../SheetTopBar';
import type { ButtonProps } from '../../Button.types';
import type { SegmentedControlProps } from '../../SegmentedControl.types';

const calls = vi.hoisted(() => ({
  snap: vi.fn(),
  camera: vi.fn(),
  copySticker: vi.fn(),
  request: vi.fn(),
  available: vi.fn(),
  canCopyCaption: vi.fn(),
  share: vi.fn(),
  pick: vi.fn(),
  copy: vi.fn(),
  write: vi.fn(),
  release: vi.fn(),
  stage: vi.fn(),
  track: vi.fn(),
  finish: vi.fn(),
  current: true,
  platform: { OS: 'ios' },
  authChanged: () => {},
}));

vi.mock('react-native', () => ({
  Platform: calls.platform,
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  ActivityIndicator: () => <div>loading</div>,
  Image: ({ source }: { source: { uri: string } }) => <span>{source.uri}</span>,
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ height: 800, fontScale: 1 }),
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
    presenterGroup,
    parentSheetId,
  }: {
    ref: Ref<{ snapToIndex: (index: number) => void }>;
    visible: boolean;
    header: ReactNode;
    children: ReactNode;
    onFullyDismissed: () => void;
    presenterGroup?: string;
    parentSheetId?: string;
  }) => {
    useImperativeHandle(ref, () => ({ snapToIndex: calls.snap }));
    useEffect(() => {
      if (!visible) {
        onFullyDismissed();
      }
    }, [visible, onFullyDismissed]);
    return visible ? (
      <div data-parent={parentSheetId} data-group={presenterGroup}>
        {header}
        {children}
      </div>
    ) : null;
  },
}));
vi.mock('../use-highlight-menu-size', () => ({
  useHighlightMenuSize: () => ({ snapPoints: ['50%', '100%'], previewHeight: 540 }),
}));
vi.mock('../../../theme/tokens', () => ({ cardCorners: {}, spacing: {}, borderRadius: {} }));
vi.mock('../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ gradeFormat: 'font' }) }));
vi.mock('../../../lib/graphql/client', () => ({ getHttpClient: () => ({ request: calls.request }) }));
vi.mock('../../../lib/instagram', () => ({ openInstagram: calls.camera }));
vi.mock('../../../lib/analytics', () => ({ track: calls.track }));
vi.mock('../../../lib/instagram-share', () => ({
  canCopyReelCaption: calls.canCopyCaption,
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
  RadialGradient: () => null,
  Stop: () => null,
  Rect: () => null,
  Circle: () => null,
  Path: () => null,
}));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ brandColors: {}, systemColors: {} }) }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../HighlightBoardThumbnail', () => ({ HighlightBoardThumbnail: () => null }));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({
    children,
    accessibilityLabel,
    accessibilityState,
    onPress,
    disabled,
  }: {
    children: ReactNode;
    accessibilityLabel: string;
    accessibilityState?: { selected: boolean };
    onPress: () => void;
    disabled: boolean;
  }) => (
    <button
      aria-label={accessibilityLabel}
      aria-pressed={accessibilityState?.selected}
      disabled={disabled}
      onClick={onPress}
    >
      {children}
    </button>
  ),
}));
const climb = {
  kind: 'climb',
  id: 'climb-1',
  angle: 40,
  boardType: 'kilter',
  layoutId: 1,
  sizeId: 7,
  setIds: '1,20',
  mirrored: true,
} as const;
const url = 'https://www.boardsesh.com/session/session-1';
const preview = { createInstagramArtwork: 'preview-png' };
const filename = '8d41c561-1f90-4e25-8b26-96a9aa67c9bd.mp4';
const clip = { uri: `file:///cache/ImagePicker/${filename}`, duration: 9100 };
const stagedUri = `file:///cache/boardsesh-reel-clips/${filename}`;

beforeEach(() => {
  vi.resetAllMocks();
  calls.current = true;
  calls.camera.mockResolvedValue({ opened: true, usedFallback: false });
  calls.canCopyCaption.mockReturnValue(true);
  calls.platform.OS = 'ios';
  calls.available.mockResolvedValue(true);
  calls.request.mockResolvedValue(preview);
  calls.pick.mockResolvedValue({ canceled: false, assets: [clip] });
  calls.stage.mockReturnValue({ uri: stagedUri, release: calls.release });
  calls.copy.mockResolvedValue(true);
  calls.write.mockImplementation(async (_png: string, _generation: number, send: (uri: string) => Promise<void>) =>
    send('file:///image.png'),
  );
});
afterEach(cleanup);

export { calls, climb, url, preview, clip, stagedUri };
