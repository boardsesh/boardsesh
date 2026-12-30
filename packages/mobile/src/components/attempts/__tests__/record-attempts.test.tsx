// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect, useImperativeHandle, type ReactNode, type Ref } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Archive } from '../../../lib/attempts/use-archive';
import type { AttemptProject } from '../../../lib/attempts/types';
import { RecordAttempts } from '../RecordAttempts';

type Container = { children?: ReactNode };
type Camera = { recordAsync: () => Promise<{ uri: string }>; stopRecording: () => void };
const phone = vi.hoisted(() => ({
  focused: true,
  change: (_state: string) => {},
  record: vi.fn(),
  stop: vi.fn(),
  save: vi.fn(),
  discard: vi.fn(),
  current: vi.fn(),
  preserve: vi.fn(),
  confirmDiscard: vi.fn(),
  access: 'all' as string | null,
  isFilm: false,
  reserve: vi.fn(),
  hold: vi.fn(),
  letGo: vi.fn(),
}));
vi.mock('../../../theme/tokens', () => ({ spacing: {} }));
vi.mock('expo-file-system', () => ({ Paths: { availableDiskSpace: 1e9 } }));
vi.mock('expo-router', () => ({ useIsFocused: () => phone.focused }));
vi.mock('posthog-react-native', () => ({ PostHogMaskView: ({ children }: Container) => <div>{children}</div> }));
vi.mock('react-native', () => ({
  View: ({ children }: Container) => <div>{children}</div>,
  ScrollView: ({ children }: Container) => <div>{children}</div>,
  StyleSheet: { create: (styles: unknown) => styles, absoluteFill: {} },
  Platform: { OS: 'ios', select: (choices: { default?: unknown }) => choices.default },
  AppState: {
    currentState: 'active',
    addEventListener: (_event: string, listener: typeof phone.change) => {
      phone.change = listener;
      return { remove: () => {} };
    },
  },
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ brandColors: {}, systemColors: {} }) }));
vi.mock('../../../lib/attempts/late-take', () => ({
  reserveLateTake: (...take: unknown[]) => {
    phone.reserve(...take);
    return phone.preserve;
  },
}));
vi.mock('../../../lib/open-app-settings', () => ({ openAppSettings: () => {} }));
vi.mock('../../../lib/board-code-scanner/use-recheck-on-foreground', () => ({ useRecheckOnForeground: () => {} }));
vi.mock('../../../hooks/use-keep-awake-while', () => ({ useKeepAwakeWhile: () => {} }));
vi.mock('../../../providers/dialog-provider', () => ({ useConfirm: () => phone.confirmDiscard }));
vi.mock('../../../lib/board-code-scanner/camera-module', () => {
  function CameraView({ onCameraReady, ref }: { onCameraReady: () => void; ref: Ref<Camera> }) {
    useImperativeHandle(ref, () => ({ recordAsync: phone.record, stopRecording: phone.stop }));
    useEffect(() => {
      onCameraReady();
    }, [onCameraReady]);
    return <div data-testid="camera" />;
  }
  return {
    loadBoardCodeCamera: () => ({ CameraView, useCameraPermissions: () => [{ granted: true }] }),
  };
});
vi.mock('../../Button', () => ({
  Button: ({ title, onPress, disabled }: { title: string; onPress: () => void; disabled?: boolean }) => (
    <button onClick={onPress} disabled={disabled}>
      {title}
    </button>
  ),
}));
vi.mock('../../Text', () => ({ Text: ({ children }: Container) => <span>{children}</span> }));
vi.mock('../../SheetTopBar', () => ({
  SheetTopBar: ({ leading }: { leading: { onPress: () => void } }) => <button onClick={leading.onPress}>Back</button>,
}));
vi.mock('../../../../modules/video-intake/src/library', () => ({}));
vi.mock('../use-photo-access', () => ({ usePhotoAccess: () => ({ access: phone.access }) }));
vi.mock('../films-to-photos', () => ({ filmsGoToPhotos: () => phone.isFilm }));
vi.mock('../attempt-import', () => ({ saveTake: phone.save }));
vi.mock('../../../lib/attempts/discard-cached-video', () => ({ discardCachedVideo: phone.discard }));

const archive = { current: phone.current, films: { hold: phone.hold } } as unknown as Archive;
const project = { climbName: 'River', angle: 40 } as AttemptProject;
const close = vi.fn();
const take = { uri: 'file:///cache/camera/take.mov' };
const capture = () => <RecordAttempts archive={archive} project={project} onClose={close} />;
beforeEach(() => {
  vi.resetAllMocks();
  phone.focused = true;
  phone.access = 'all';
  phone.current.mockReturnValue(true);
  phone.isFilm = false;
  phone.hold.mockReturnValue(phone.letGo);
});
afterEach(cleanup);

describe('recording interruptions', () => {
  it.each(['background', 'focus loss', 'manual stop then background'])(
    'keeps the same camera until finalization on %s',
    async (cause) => {
      let finish!: (recorded: typeof take) => void;
      phone.record.mockReturnValue(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      const view = render(capture());
      const mounted = screen.getByTestId('camera');
      fireEvent.click(screen.getByText('attempts.record'));
      if (cause === 'focus loss') {
        phone.focused = false;
        view.rerender(capture());
      } else {
        if (cause === 'manual stop then background') {
          fireEvent.click(screen.getByText('attempts.stop'));
        }
        act(() => {
          phone.change('inactive');
          phone.change('background');
        });
      }
      expect(phone.stop).toHaveBeenCalledOnce();
      expect(screen.getByTestId('camera')).toBe(mounted);
      expect(phone.save).not.toHaveBeenCalled();
      await act(async () => finish(take));
      expect(phone.save).toHaveBeenCalledWith(archive, project, take.uri, {
        started: expect.any(Number),
        isFilm: false,
      });
      expect(screen.queryByTestId('camera')).toBeNull();
      phone.focused = true;
      view.rerender(capture());
      act(() => phone.change('active'));
      expect(screen.getByText('attempts.again')).toBeTruthy();
      expect(phone.discard).not.toHaveBeenCalled();
    },
  );

  it('can record again when a short interruption ends before finalization', async () => {
    let finish!: (recorded: typeof take) => void;
    phone.record
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      )
      .mockResolvedValueOnce(take);
    render(capture());
    fireEvent.click(screen.getByText('attempts.record'));
    act(() => phone.change('inactive'));
    act(() => phone.change('active'));
    await act(async () => finish(take));
    fireEvent.click(screen.getByText('attempts.again'));
    await waitFor(() => expect(phone.save).toHaveBeenCalledTimes(2));
    expect(phone.stop).toHaveBeenCalledOnce();
  });

  it('keeps a failed take for retry until the climber confirms discard', async () => {
    phone.record.mockResolvedValue(take);
    phone.save.mockRejectedValue(new Error('Decoder unavailable'));
    phone.confirmDiscard.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    render(capture());
    fireEvent.click(screen.getByText('attempts.record'));
    await screen.findByText('actions.retry');
    fireEvent.click(screen.getByText('Back'));
    await waitFor(() => expect(phone.confirmDiscard).toHaveBeenCalledOnce());
    expect(phone.discard).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Back'));
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(phone.discard).toHaveBeenCalledWith(take.uri);
    expect(phone.preserve).not.toHaveBeenCalled();
  });

  it('preserves a failed take awaiting retry if the account changes', async () => {
    phone.record.mockResolvedValue(take);
    phone.save.mockRejectedValue(new Error('Decoder unavailable'));
    const view = render(capture());
    fireEvent.click(screen.getByText('attempts.record'));
    await screen.findByText('actions.retry');
    expect(phone.preserve).not.toHaveBeenCalled();
    phone.current.mockReturnValue(false);
    view.unmount();
    expect(phone.preserve).toHaveBeenCalledWith(take.uri);
    expect(phone.discard).not.toHaveBeenCalled();
  });

  it('preserves a take if the archive retires during the decoder probe', async () => {
    phone.record.mockResolvedValue(take);
    phone.save.mockImplementation(async () => {
      phone.current.mockReturnValue(false);
      throw new Error('Account retired');
    });
    render(capture());
    fireEvent.click(screen.getByText('attempts.record'));
    await screen.findByText('attempts.cameraFailed');
    expect(phone.preserve).toHaveBeenCalledWith(take.uri);
    expect(phone.discard).not.toHaveBeenCalled();
  });

  it('cannot file a late result under a replacement account', async () => {
    phone.record.mockImplementation(async () => {
      phone.current.mockReturnValue(false);
      return take;
    });
    render(capture());
    fireEvent.click(screen.getByText('attempts.record'));
    await screen.findByText('attempts.cameraFailed');
    expect(phone.save).not.toHaveBeenCalled();
    expect(phone.preserve).toHaveBeenCalledWith(take.uri);
    expect(phone.discard).not.toHaveBeenCalled();
  });
});

describe('a take that goes to the photos of the climber', () => {
  it('is marked as one, also when it ends after they signed out, and nothing moves under the camera', async () => {
    phone.isFilm = true;
    phone.record.mockResolvedValue(take);
    const view = render(capture());
    expect(phone.hold).toHaveBeenCalledOnce();
    expect(screen.getByText('filmed.camera')).toBeTruthy();
    fireEvent.click(screen.getByText('attempts.record'));
    await waitFor(() =>
      expect(phone.save).toHaveBeenCalledWith(archive, project, take.uri, {
        started: expect.any(Number),
        isFilm: true,
      }),
    );
    expect(phone.reserve).toHaveBeenCalledWith(archive, project, expect.any(Number), { isFilm: true });
    expect(screen.getByText('filmed.taken')).toBeTruthy();
    expect(phone.letGo).not.toHaveBeenCalled();
    view.unmount();
    expect(phone.letGo).toHaveBeenCalledOnce();
  });

  it.each([
    ['unasked', 'filmed.camera'],
    ['limited', 'filmed.camera'],
    [null, 'filmed.camera'],
    ['denied', 'filmed.cameraOff'],
    ['blocked', 'filmed.cameraOff'],
  ])('says where it goes when access is %s', (access, words) => {
    phone.isFilm = true;
    phone.access = access;
    render(capture());
    expect(screen.getByText(words)).toBeTruthy();
  });

  it('is not promised where the phone does not take it', () => {
    render(capture());
    expect(screen.queryByText('filmed.camera')).toBeNull();
    expect(screen.getByText('attempts.saved')).toBeTruthy();
  });
});
